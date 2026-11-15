// Utilidades de proximidad geográfica para filtrar puntos (comercios, y en el
// futuro otros POIs) según su cercanía al TRAZADO de una ruta, no en línea
// recta desde la posición del usuario.
//
// Todas las coordenadas de ruta van en formato GeoJSON [lng, lat] (así las
// devuelve el Directions API). Los puntos a evaluar se pasan como { lat, lng }.

const EARTH_RADIUS_M = 6_371_000;

/**
 * Distancia mínima (en metros) de un punto al trazado de una polilínea.
 * Usa proyección equirectangular local: precisa para las distancias cortas
 * (< algunos km) con las que trabajamos aquí y mucho más barata que Haversine
 * segmento a segmento.
 */
export function distanceToPolylineMeters(
  point: { lat: number; lng: number },
  polyline: [number, number][], // [lng, lat][]
): number {
  if (!polyline || polyline.length === 0) return Infinity;

  // Escala metros/grado alrededor de la latitud del punto.
  const latRad = (point.lat * Math.PI) / 180;
  const mPerDegLat = (Math.PI / 180) * EARTH_RADIUS_M;
  const mPerDegLng = mPerDegLat * Math.cos(latRad);

  // Proyecta a un plano local en metros (relativo al punto).
  const px = 0;
  const py = 0;
  const proj = (lng: number, lat: number): [number, number] => [
    (lng - point.lng) * mPerDegLng,
    (lat - point.lat) * mPerDegLat,
  ];

  // Un solo vértice: distancia directa.
  if (polyline.length === 1) {
    const [x, y] = proj(polyline[0][0], polyline[0][1]);
    return Math.hypot(x - px, y - py);
  }

  let min = Infinity;
  for (let i = 0; i < polyline.length - 1; i++) {
    const [ax, ay] = proj(polyline[i][0], polyline[i][1]);
    const [bx, by] = proj(polyline[i + 1][0], polyline[i + 1][1]);
    min = Math.min(min, pointToSegmentMeters(px, py, ax, ay, bx, by));
  }
  return min;
}

/** Distancia de (px,py) al segmento (ax,ay)-(bx,by), todo en metros. */
function pointToSegmentMeters(
  px: number, py: number,
  ax: number, ay: number,
  bx: number, by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - ax, py - ay); // segmento degenerado
  // Proyección escalar del punto sobre el segmento, acotada a [0,1].
  let t = ((px - ax) * dx + (py - ay) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  const cx = ax + t * dx;
  const cy = ay + t * dy;
  return Math.hypot(px - cx, py - cy);
}

/** True si el punto está a `maxMeters` o menos del trazado de la ruta. */
export function isNearRoute(
  point: { lat: number; lng: number },
  polyline: [number, number][],
  maxMeters: number,
): boolean {
  return distanceToPolylineMeters(point, polyline) <= maxMeters;
}
