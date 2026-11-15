# Tarea 1 — Fix del SOS (rama `fix/sos-hold`)

Estado: **implementado y con tests automáticos; pendiente de probar en dispositivo físico.**
No se ha hecho push, ni build de tienda, ni se ha llamado al 112.

## Causa raíz

**"No llama al 112" — confirmada en el código.** El gesto nunca abría el marcador: lo único que existía era un diálogo "¿Quieres llamar al 112?" programado **10 s después** de entrar en la pantalla de SOS activo. `call112()` era código muerto.

**"Solo funciona a la segunda" — causa probable, no reproducida en dispositivo.** Tres defectos que solo afectan al primer intento (cámara fría, permiso sin conceder):

1. El aviso a contactos se creaba **detrás** del arranque de la cámara (timeouts encadenados de 5 s + 4 s + 4 s) y de la ubicación (hasta 6 s). A la segunda, con todo caliente, iba al instante.
2. Si la creación del aviso fallaba, solo había un `console.error`: se veía la pantalla de SOS sin alerta, sin grabación y sin avisar a nadie.
3. La cámara se arrancaba **dentro del gesto**. Si faltaba el permiso, el diálogo del sistema cancelaba el toque. Además, al pulsar se sustituía el icono que se estaba tocando y el disparo dependía de que terminara una animación.

## Qué ha cambiado

| Archivo | Cambio |
|---|---|
| `src/hooks/holdController.ts` (nuevo) | Máquina de estados `idle → holding → triggered → cooldown` con un único temporizador propio. Disparo idempotente. |
| `src/hooks/useHoldToTrigger.ts` (nuevo) | Envoltorio React; callbacks por ref (sin closures antiguos). |
| `src/services/emergencyCall.ts` (nuevo) | `EMERGENCY_NUMBER = '112'` fijo, `dialEmergency()` y **modo simulación**. |
| `src/components/layout/MobileShell.tsx` | El botón SOS usa el hook. **3 s** (antes 1,8 s). Captura del puntero, cancelación por `pointercancel`/segundo plano, barra de progreso, háptica al empezar y al disparar, `aria-label`. La cámara solo se precalienta si el permiso ya está concedido. |
| `src/pages/SOSActivePage.tsx` | Diálogo Sí/No del 112 **inmediato** (una vez por activación). Aviso y cámara **en paralelo**. 3 reintentos automáticos y, si falla, aviso visible con botón "Reintentar". Si el marcador no se abre, modal con el **112** en grande. |
| `src/services/sosService.ts` | Ubicación, batería y contexto en paralelo y con tope de tiempo. Eliminado `call112()`. |
| `src/locales/*.json` | Bloque `sos_hold` en los 7 idiomas. |

**Cambio de comportamiento a validar por Iker/Roger:** un **toque corto** en el botón SOS (antes no hacía nada) abre ahora una confirmación "¿Activar el SOS?" con Cancelar / Activar SOS. Es la alternativa accesible para VoiceOver, TalkBack y teclado, donde mantener 3 s es difícil.

No ha hecho falta tocar `Info.plist` ni `AndroidManifest.xml`: no se usa `canOpenURL`.

## Modo simulación (nunca llamar al 112 en pruebas)

- `npm run dev`, navegador y tests: siempre simulación. Al pulsar "Sí" aparece el modal con el texto "Simulación… No se ha llamado".
- **Builds internas (TestFlight / internal testing): compilar con `VITE_SOS_SIMULATE_CALL=true`.**
  ```
  VITE_SOS_SIMULATE_CALL=true npm run build && npx cap sync
  ```
- ⚠️ Un build normal (`npm run build`) en un dispositivo **marca el 112 de verdad** al pulsar "Sí". El build de tienda debe hacerse **sin** esa variable.

## Tests

```
npx vitest run src/tests/hold-controller.test.ts src/tests/emergency-call.test.ts src/tests/sos-hold-button.test.tsx
```

32 tests nuevos, todos pasan: disparo a los 3000 ms al primer intento, cancelación a los 2999 ms, doble pulsación, dedo mantenido tras el disparo, desmontaje durante la pulsación, `pointercancel`, segundo plano, permiso de cámara sin conceder, SOS ya en curso, confirmación accesible y simulación del 112.

`npm test` completo: 77 pasan, 1 falla (`native-background-location.test.ts`, **ya fallaba antes** de esta rama). `npm run build` correcto.

## Checklist de prueba manual (dispositivo físico, build con `VITE_SOS_SIMULATE_CALL=true`)

Repetir en **iPhone** (donde Roger vio el fallo) y en **Android**.

- [ ] **App en frío** (cerrada del todo → abrir): mantener 3 s → se activa **a la primera**.
- [ ] App tras volver de **segundo plano** (5 min): mantener 3 s → se activa a la primera.
- [ ] **Instalación limpia sin permiso de cámara**: mantener 3 s → se activa a la primera; el permiso se pide ya en la pantalla de SOS, no durante el gesto.
- [ ] Permiso de cámara **denegado**: el SOS se activa igualmente y avisa a los contactos.
- [ ] Soltar a los ~2 s: se cancela, no se activa nada, no queda la pantalla roja.
- [ ] Durante la pulsación: barra de progreso, vibración creciente y texto "Mantén pulsado 3 s para activar el SOS".
- [ ] Al activarse aparece **al instante** "¿Quieres llamar al 112?".
- [ ] "Sí" → modal "Simulación" con el 112 en grande (no se abre el marcador).
- [ ] "No" → se cierra y el SOS sigue activo.
- [ ] Con "Llamada al 112" desactivada en Ajustes → no aparece el diálogo.
- [ ] El contacto de confianza recibe el aviso con la ubicación.
- [ ] **Modo avión** → mantener 3 s → aparece "No hemos podido avisar a tus contactos" con "Reintentar"; al recuperar red, "Reintentar" funciona.
- [ ] Mantener el dedo 10 s tras el disparo: no se crea un segundo aviso.
- [ ] Con un SOS ya activo, volver a mantener: vuelve a la pantalla del SOS sin crear otro aviso ni volver a preguntar por el 112.
- [ ] Toque corto → confirmación "¿Activar el SOS?"; Cancelar no activa nada.
- [ ] **VoiceOver / TalkBack**: el botón se lee como "SOS. Mantén pulsado 3 segundos…"; doble toque → confirmación → "Activar SOS" funciona.
- [ ] Solo cuando todo lo anterior esté bien, y **avisando antes**, validar con un build sin simulación que "Sí" abre la confirmación del sistema (iOS) / el marcador (Android) **sin llegar a llamar**.

## Pendiente / decisiones de Iker y Roger

1. **Confirmar en el iPhone de Roger** que el primer intento ya funciona. Si no, hacen falta los logs del dispositivo (`[SOS-Active-Page] Activation attempt…`).
2. **Android declara `CALL_PHONE` y tiene `CallPhonePlugin` (llamada directa con `ACTION_CALL`) sin usar.** Es un permiso sensible para Google Play; propongo eliminar ambos. No lo he tocado.
3. El texto del ajuste "Llamada al 112" dice "Abre el marcador con el 112 al activar el aviso"; ahora primero pregunta. Propongo "Te pregunta si quieres llamar al 112 al activar el aviso" (7 idiomas).
4. Las traducciones `sos_hold` en de/fr/it/pt las he escrito yo: conviene revisarlas.
5. `SOSActivePage` sigue con el resto de textos en castellano fijo (sin i18n); fuera del alcance de este fix.
6. **Versión propuesta:** Android `3.4.3` (versionCode 1338) e iOS con el siguiente número de build. No he cambiado ningún número de versión ni subido nada.
7. El commit `wip:` anterior a esta rama contiene todo el trabajo que estaba sin commitear en `feat/rutas-inteligente-rapida` (solo local).
