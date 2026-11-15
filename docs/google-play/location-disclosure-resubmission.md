# Corrección del rechazo de ubicación — 29 septiembre 2026

## Motivo

Google requiere un aviso dentro de la aplicación, inmediatamente antes del consentimiento y del permiso de ubicación, que explique los datos recogidos, su uso y destinatarios. La ficha de Play y la política de privacidad no sustituyen ese aviso.

Fuente: https://support.google.com/googleplay/android-developer/answer/10144311#prominent-disclosure

## Cambios implementados

- Avisos separados para ubicación en primer plano y en segundo plano, con aceptación explícita y «Ahora no».
- Explicación de ubicación precisa, envío a servidores, círculo de confianza, contactos SOS y trayectos compartidos.
- El aviso de segundo plano dice expresamente «incluso cuando la app está cerrada o no está en uso» y explica que el seguimiento no depende de un trayecto activo.
- Consentimiento versionado por cuenta. El permiso del sistema y la aceptación del aviso son conceptos distintos.
- Inicio de seguimiento retirado de los callbacks de autenticación. Solo se inicia tras onboarding y pasando por los avisos.
- Las peticiones de mapa, Home, rutas y SOS pasan por un servicio común; ningún acceso debe importar directamente la API de geolocalización salvo ese servicio y la comprobación de permisos (solo lectura).
- Solicitudes simultáneas serializadas. Rechazar no inicia el SDK ni muestra automáticamente otro aviso en esa sesión.
- Ajustes permite volver a revisar las decisiones de ubicación.
- Retirado el antiguo watcher community y el registro ficticio de «Siempre» al pulsar un botón.

## Párrafo propuesto para la descripción de Google Play (NO publicado)

RedCarpet utiliza tu ubicación para mostrarte en el mapa, calcular rutas y compartir tu posición con tu círculo de confianza y los contactos que elijas para tus alertas SOS y trayectos compartidos. Si aceptas el seguimiento en segundo plano y concedes el permiso correspondiente, RedCarpet recoge y envía tu ubicación a sus servidores incluso cuando la aplicación está cerrada o no está en uso. El seguimiento continúa mientras mantengas la sesión iniciada y el permiso de ubicación, aunque no tengas un trayecto activo. Puedes detenerlo cerrando sesión o retirando el permiso en los ajustes del dispositivo.

## Verificación antes de reenviar a Google

1. Instalación limpia en Android: grabar el onboarding, aviso de ubicación, aceptación y permiso del sistema; después el aviso de segundo plano y el permiso/ajustes correspondientes.
2. «Ahora no» y botón Atrás no deben provocar acceso a ubicación ni activar seguimiento. La app debe seguir navegable.
3. Conceder solo ubicación aproximada o solo «Mientras se usa»: no presentarlo como «Siempre».
4. Usuarios existentes con permiso concedido deben ver el nuevo aviso antes del acceso controlado por la aplicación. Comprobar también actualización desde el AAB rechazado y que no queda un servicio nativo anterior ejecutándose sin aceptación.
5. Revocar permisos en Ajustes y regresar: comprobar la secuencia de aviso y permiso.
6. Probar ubicación con pantalla bloqueada, cerrar sesión y comprobar que el servicio deja de enviar ubicaciones.
7. La sección Seguridad de los datos, política de privacidad, declaración de ubicación en segundo plano y vídeo de revisión deben describir el mismo comportamiento. No se han modificado en Play Console desde esta tarea.
8. Identificar el versionCode del AAB rechazado y generar uno superior para el reenvío.

## Pendientes de producción

El Manifest local todavía contiene `PEGA_AQUI_TU_LICENCIA_ANDROID`. No es una licencia de Transistor válida. El código de consentimiento no resuelve ese pendiente. No marcar el AAB como listo para publicación hasta configurar la licencia y comprobar la compilación release en un dispositivo real.

La prueba automatizada verifica la secuencia y el bloqueo del acceso. No sustituye la prueba de diálogos nativos, reinicio/segundo plano y aceptación de la revisión de Google.

## Validación realizada

- 14 pruebas automatizadas de consentimiento y UI: correctas.
- `npm run build`: correcto.
- `cap sync android`: correcto.
- `:app:assembleDebug`: correcto; APK cotejado con el bundle web final.
- Typecheck global: quedan errores preexistentes en otros módulos/imports sin usar; no se declara limpio.
- No se ha generado ni reenviado un nuevo AAB release, ni verificado el flujo en un dispositivo físico.
