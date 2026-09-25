// Puntos turísticos de la CIUDAD de Lleida (no la provincia). Datos curados y
// estáticos: los monumentos no cambian, así que no hace falta BD ni migración.
// Coordenadas aproximadas al centro de cada sitio; ajústalas aquí si alguna baila.

export interface TouristSpot {
    id: string;
    name: string;
    category: 'monumento' | 'museo' | 'parque' | 'religioso' | 'cultura';
    description: string;
    lat: number;
    lng: number;
}

// Centro aproximado de la ciudad de Lleida — usado para acotar el zoom a la ciudad.
export const LLEIDA_CENTER = { lat: 41.6167, lng: 0.6222 };

export const LLEIDA_TOURIST_SPOTS: TouristSpot[] = [
    {
        id: 'seu-vella',
        name: 'La Seu Vella',
        category: 'monumento',
        description: 'La antigua catedral gótica sobre el Turó de la Seu Vella, el símbolo de Lleida, con su claustro y campanario y vistas de toda la ciudad.',
        lat: 41.61863, lng: 0.62731,
    },
    {
        id: 'castell-suda',
        name: 'Castell de la Suda (Castell del Rei)',
        category: 'monumento',
        description: 'Fortaleza andalusí y residencia real medieval junto a la Seu Vella, en lo alto del turó.',
        lat: 41.61925, lng: 0.62640,
    },
    {
        id: 'castell-gardeny',
        name: 'Castell de Gardeny',
        category: 'monumento',
        description: 'Conjunto templario del siglo XII, uno de los mejor conservados de Cataluña, sobre el turó de Gardeny.',
        lat: 41.61045, lng: 0.61525,
    },
    {
        id: 'catedral-nova',
        name: 'Catedral Nova de Lleida',
        category: 'religioso',
        description: 'La Catedral de la Immaculada Concepció, de estilo barroco y neoclásico, en el corazón de la ciudad.',
        lat: 41.61460, lng: 0.62675,
    },
    {
        id: 'paeria',
        name: 'Palau de la Paeria',
        category: 'monumento',
        description: 'Ayuntamiento histórico de Lleida, palacio románico-gótico del siglo XIII en el Carrer Major.',
        lat: 41.61480, lng: 0.62805,
    },
    {
        id: 'museu-lleida',
        name: 'Museu de Lleida',
        category: 'museo',
        description: 'Museo diocesano y comarcal con arte y arqueología del territorio, desde la prehistoria hasta hoy.',
        lat: 41.61295, lng: 0.62460,
    },
    {
        id: 'hospital-santa-maria',
        name: 'Antic Hospital de Santa Maria',
        category: 'cultura',
        description: 'Edificio gótico-renacentista con patio de arcadas, hoy sede del Institut d\'Estudis Ilerdencs.',
        lat: 41.61420, lng: 0.62615,
    },
    {
        id: 'sant-llorenc',
        name: 'Església de Sant Llorenç',
        category: 'religioso',
        description: 'Iglesia de transición del románico al gótico (siglos XII-XIII) con notables retablos.',
        lat: 41.61565, lng: 0.62745,
    },
    {
        id: 'camps-elisis',
        name: 'Camps Elisis',
        category: 'parque',
        description: 'El gran parque histórico de Lleida junto al río Segre, ideal para pasear.',
        lat: 41.62160, lng: 0.63160,
    },
    {
        id: 'parc-mitjana',
        name: 'Parc de la Mitjana',
        category: 'parque',
        description: 'Bosque de ribera y espacio natural protegido a orillas del Segre, con rutas y fauna.',
        lat: 41.62950, lng: 0.62100,
    },
    {
        id: 'auditori-granados',
        name: 'Auditori Enric Granados',
        category: 'cultura',
        description: 'Principal auditorio de la ciudad, referente de la música clásica en Lleida.',
        lat: 41.61670, lng: 0.62090,
    },
    {
        id: 'mercat-pla',
        name: 'Mercat del Pla',
        category: 'cultura',
        description: 'Mercado histórico y punto de encuentro en pleno centro, junto al eje comercial del Carrer Major.',
        lat: 41.61520, lng: 0.62890,
    },
];
