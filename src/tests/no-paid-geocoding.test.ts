// Guardia de coste: prohibido llamar a la API de Geocoding de Mapbox (v5 o v6)
// desde el cliente o desde el código de la app. Una factura de 500 € vino de
// geocoding v5. Si este test falla, NO subas el cambio: busca una alternativa
// gratuita (Supabase / datos propios) en vez de añadir la llamada.
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const SRC = join(__dirname, '..');
// Solo v5 (y la API legacy mapbox.places, que es v5). El reverse v6 de
// trustedContacts se mantiene: tiene cupo gratuito y presupuesto propio.
const FORBIDDEN = [
    /geocoding\/v5/i,
    /mapbox\.places/i,
    /api\.mapbox\.com\/geocoding/i,
];

function walk(dir: string, out: string[] = []): string[] {
    for (const name of readdirSync(dir)) {
        const full = join(dir, name);
        if (statSync(full).isDirectory()) walk(full, out);
        else if (/\.(ts|tsx|js|jsx)$/.test(name) && !name.endsWith('.test.ts') && !name.endsWith('.test.tsx')) out.push(full);
    }
    return out;
}

describe('coste Mapbox: sin geocoding de pago', () => {
    it('ningún archivo de src llama a Mapbox Geocoding v5 (legacy)', () => {
        const offenders = walk(SRC)
            .filter(file => FORBIDDEN.some(re => re.test(readFileSync(file, 'utf8'))))
            .map(file => relative(SRC, file));
        expect(offenders).toEqual([]);
    });
});
