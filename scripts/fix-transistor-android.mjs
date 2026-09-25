// Los plugins de Transistor declaran en su package.json `capacitor: { ios: {...} }`
// SIN la entrada `android`, así que `npx cap sync android` NO los registra y el
// tracking en 2º plano de Android queda muerto. patch-package no puede arreglarlo
// porque excluye package.json de los parches. Este script (encadenado al postinstall)
// vuelve a inyectar la entrada `android` de forma idempotente tras cada `npm install`.

import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const pkgs = [
    'node_modules/@transistorsoft/capacitor-background-geolocation/package.json',
    'node_modules/@transistorsoft/capacitor-background-fetch/package.json',
];

for (const pkg of pkgs) {
    if (!existsSync(pkg)) {
        console.warn(`[fix-transistor-android] no encontrado (omitido): ${pkg}`);
        continue;
    }
    const j = JSON.parse(readFileSync(pkg, 'utf8'));
    j.capacitor = j.capacitor || {};
    if (!j.capacitor.ios) j.capacitor.ios = { src: 'ios' };
    if (j.capacitor.android?.src === 'android') continue; // ya aplicado
    j.capacitor.android = { src: 'android' };
    writeFileSync(pkg, JSON.stringify(j, null, 2) + '\n');
    console.log(`[fix-transistor-android] capacitor.android añadido a ${j.name}`);
}
