// Les fiches fabricant sont consultatives. Le restant affiché provient de l’ACE.
export const manufacturerProfiles = {
  'PLA Basic Refill': {
    material: 'PLA', type: 'Basic Refill',
    url: 'https://store.anycubic.com/products/pla-basic-refill',
    density: 1.24, nozzle: [190, 230], bed: [55, 56], drying: [45, 50], hours: [6, 8],
    speed: [50, 200], flow: 12, minNozzle: 0.2,
  },
  'PLA Basic': {
    material: 'PLA', type: 'Basic',
    url: 'https://store.anycubic.com/products/pla-filament',
    communityVariants: {
      '#212721': 'https://3dfilamentprofiles.com/filament/details/560',
      '#927968': 'https://3dfilamentprofiles.com/filament/details/2830',
    },
    datasheet: 'https://cdn.shopify.com/s/files/1/0698/1235/5357/files/ANYCUBIC_TDS_PLA_V3.0.pdf?v=1757585748',
    // Plages et propriétés de la fiche v3.0 : les pages produit gardent un tableau de gamme plus ancien (50–80 °C).
    density: 1.24, nozzle: [190, 230], bed: [55, 65], drying: [45, 50], hours: [6, 8],
    speed: [50, 200], flow: 12, minNozzle: 0.2,
    // Masse de la bobine vide relevée par l’Open Filament Database (MIT), absente des pages Anycubic.
    emptySpool: 125,
    properties: {
      glassTransition: 61.2, melting: 166, vicat: 55, heatDeflection: 54,
      tensile: [48, 5], elongation: [8, 1], bending: [90, 3], impact: [22, 1],
    },
  },
  'PLA+': {
    material: 'PLA', type: '+',
    url: 'https://store.anycubic.com/products/pla-plus-filament',
    datasheet: 'https://cdn.shopify.com/s/files/1/0698/1235/5357/files/ANYCUBIC_TDS_PLA__V3.0.pdf?v=1757589534',
    density: 1.21, nozzle: [190, 230], bed: [55, 65], minNozzle: 0.2,
    properties: {
      glassTransition: 54.2, melting: 162, vicat: 52, heatDeflection: 50,
      tensile: [45, 5], elongation: [12, 1], bending: [82, 8], impact: [28, 1],
    },
  },
  'PLA+ Refill': {
    material: 'PLA', type: '+ Refill',
    url: 'https://store.anycubic.com/products/pla-plus-refill',
    density: 1.21, nozzle: [190, 230], bed: [55, 65], drying: [45, 50], hours: [6, 8],
    speed: [50, 200], flow: 12, minNozzle: 0.2,
  },
  'PLA High Speed': {
    material: 'PLA', type: 'High Speed',
    url: 'https://eu.anycubic.com/products/high-speed-pla-filament',
    datasheet: 'https://cdn.shopify.com/s/files/1/0245/5519/2380/files/ANYCUBIC_TDS_PLA_HS_V3.0_f6a755c1-ca60-48f9-8707-c805ceaf62d8.pdf?v=1795144677',
    density: 1.19, nozzle: [190, 260], bed: [55, 56], drying: [45, 50], hours: [6, 8],
    flow: 18, minNozzle: 0.2,
    properties: {
      glassTransition: 55.1, melting: 157, vicat: 54.1, heatDeflection: 52,
      tensile: [45, 5], elongation: [9, 1], bending: [82, 8], impact: [21, 1],
    },
  },
  'PLA Matte': {
    material: 'PLA', type: 'Matte',
    url: 'https://eu.anycubic.com/products/matte-pla-filament',
    datasheet: 'https://cdn.shopify.com/s/files/1/0245/5519/2380/files/ANYCUBIC_TDS_PLA_Matte_V3.0.pdf?v=1758527075',
    density: 1.25, nozzle: [190, 230], bed: [60, 65], drying: [55, 65], hours: [6, 8],
    speed: [50, 250], flow: 12,
    properties: {
      glassTransition: 64, melting: 162.6, vicat: 62.7, heatDeflection: 57.4,
      tensile: [23, 2], elongation: [28, 3], bending: [40, 1], impact: [24, 0.18],
    },
  },
  'PLA Silk': {
    material: 'PLA', type: 'Silk',
    url: 'https://eu.anycubic.com/products/silk-pla-filament',
    datasheet: 'https://cdn.shopify.com/s/files/1/0245/5519/2380/files/ANYCUBIC_TDS_PLA_silk_V3.0.pdf?v=1758526566',
    density: 1.22, nozzle: [210, 240], bed: [55, 65], drying: [55, 65], hours: [6, 8],
    speed: [50, 250], flow: 8, minNozzle: 0.4,
    properties: {
      glassTransition: 55.6, melting: 164, vicat: 54, heatDeflection: 53,
      tensile: [37, 4], elongation: [28, 5], bending: [66, 4], impact: [20, 2],
    },
  },
  'PLA Silk Dual/Tri-Color': {
    material: 'PLA', type: 'Silk Dual/Tri-Color',
    url: 'https://store.anycubic.com/products/silk-pla-dual-tri-color-filament',
    datasheet: 'https://cdn.shopify.com/s/files/1/0245/5519/2380/files/ANYCUBIC_TDS_PLA_silk_V3.0.pdf?v=1758526566',
    density: 1.22, nozzle: [210, 240], bed: [55, 56], drying: [55, 65], hours: [6, 8],
    speed: [50, 250], flow: 8, minNozzle: 0.4,
    // Le PDF est commun au Silk. La page Dual/Tri-Color confirme ces sept valeurs, sans transition vitreuse.
    properties: {
      melting: 164, vicat: 54, heatDeflection: 53,
      tensile: [37, 4], elongation: [28, 5], bending: [66, 4], impact: [20, 2],
    },
  },
  'PLA Galaxy': {
    material: 'PLA', type: 'Galaxy',
    url: 'https://store.anycubic.com/products/pla-galaxy',
    datasheet: 'https://cdn.shopify.com/s/files/1/0983/5354/5535/files/ANYCUBIC_TDS_PLA_Galaxy__V3.0.pdf?v=1794389581',
    nozzle: [200, 230], bed: [60, 65], drying: [55, 60], hours: [6, 8], minNozzle: 0.4,
    properties: {
      glassTransition: 58, melting: 156, vicat: 56, heatDeflection: 53,
      tensile: [55, 4], elongation: [12, 4], bending: [95, 2], impact: [25, 3],
    },
  },
  'PLA Metal': {
    material: 'PLA', type: 'Metal',
    url: 'https://eu.anycubic.com/products/pla-metal-filament',
    datasheet: 'https://cdn.shopify.com/s/files/1/0245/5519/2380/files/ANYCUBIC_TDS_PLA_Metal_V3.0_3.pdf?v=1795144968',
    density: 1.2, nozzle: [200, 230], bed: [50, 60], drying: [55, 65], hours: [6, 8],
    speed: [40, 250], flow: 12, minNozzle: 0.4,
    properties: {
      melting: 160, vicat: 67, heatDeflection: 58,
      tensile: [46, 1.5], elongation: [15.5, 1.4], bending: [75, 2], impact: [25, 2],
    },
  },
  'PLA-CF': {
    material: 'PLA', type: 'CF',
    url: 'https://store.anycubic.com/products/pla-cf-filament',
    datasheet: 'https://cdn.shopify.com/s/files/1/0245/5519/2380/files/ANYCUBIC_TDS_PLA-CF_V3.0.pdf?v=1773826087',
    density: 1.22, nozzle: [210, 250], bed: [55, 70], drying: [55, 55], hours: [6, 8],
    speed: [40, 250], flow: 20,
    minNozzle: 0.4, nozzleMaterial: 'Acier trempé',
    properties: {
      melting: 165, vicat: 69, heatDeflection: 60,
      tensile: [44, 3], elongation: [10.5, 1.5], bending: [74, 5], impact: [25, 2],
    },
  },
  'PLA Translucent': {
    material: 'PLA', type: 'Translucent',
    url: 'https://store.anycubic.com/products/pla-translucent',
    datasheet: 'https://cdn.shopify.com/s/files/1/0983/5354/5535/files/ANYCUBIC_TDS_PLA_Translucent_V3.0.pdf?v=1787795748',
    drying: [50, 55], hours: [6, 8], minNozzle: 0.2,
    properties: {
      melting: 165, vicat: 63, heatDeflection: 54,
      tensile: [49, 2], elongation: [9, 1.5], bending: [83, 3], impact: [25, 1],
    },
  },
  'PLA Special': {
    material: 'PLA', type: 'Special',
    url: 'https://store.anycubic.com/collections/filaments',
    nozzle: [190, 230], bed: [55, 65], minNozzle: 0.2,
  },
  'PLA Marble': {
    material: 'PLA', type: 'Marble',
    url: 'https://eu.anycubic.com/products/pla-marble',
    communityVariants: {
      '#EFF0F1': 'https://3dfilamentprofiles.com/filament/details/15191',
    },
    datasheet: 'https://cdn.shopify.com/s/files/1/0245/5519/2380/files/ANYCUBIC_TDS_PLA_Marble_V3.0.pdf?v=1758283111',
    density: 1.37, nozzle: [200, 230], bed: [55, 65], drying: [55, 65], hours: [6, 8],
    speed: [50, 250], flow: 12, minNozzle: 0.4,
    // Propriétés de la fiche technique PLA Marble v3.0 (valeurs « typiques », pièces imprimées à plat X-Y, ISO 11357-1, 306, 75-2, 527, 178, 179).
    // Masse de la bobine vide et matériau de la buse : absents de cette fiche.
    properties: {
      glassTransition: 58.2, melting: 161, vicat: 56, heatDeflection: 54,
      tensile: [45, 3], elongation: [12, 2], bending: [75, 2], impact: [25, 3],
    },
  },
  'PLA Glow': {
    material: 'PLA', type: 'Glow',
    url: 'https://store.anycubic.com/products/pla-glow',
    profileSource: 'https://3dfilamentprofiles.com/filament/details/25687',
    datasheet: 'https://cdn.shopify.com/s/files/1/0245/5519/2380/files/ANYCUBIC_TDS_PLA_Glow_V3.0.pdf?v=1758527363',
    density: 1.26, nozzle: [200, 230], bed: [60, 70], drying: [60, 65], hours: [6, 8],
    speed: [50, 250], flow: 12, minNozzle: 0.4,
    // Propriétés de la fiche technique PLA Glow v3.0 (valeurs « typiques », X-Y). La fiche ne donne pas la masse de la bobine vide.
    properties: {
      glassTransition: 56, melting: 162, vicat: 55.1, heatDeflection: 53,
      tensile: [49, 3], elongation: [8.9, 1.3], bending: [79, 3], impact: [18.77, 1.23],
    },
  },
  PETG: {
    material: 'PETG', type: 'Basic',
    url: 'https://eu.anycubic.com/products/petg',
    datasheet: 'https://cdn.shopify.com/s/files/1/0698/1235/5357/files/ANYCUBIC_TDS_PETG_V3.0.pdf?v=1757584046',
    density: 1.23, nozzle: [230, 250], bed: [60, 70], drying: [55, 65], hours: [6, 8],
    speed: [50, 250], flow: 12, minNozzle: 0.2,
    // Propriétés de la fiche technique PETG v3.0 (valeurs « typiques », X-Y). Fusion non mesurée (matériau amorphe) : la fiche met « / ».
    properties: {
      glassTransition: 74.1, vicat: 72, heatDeflection: 69,
      tensile: [52, 1], elongation: [13, 1], bending: [80, 2], impact: [45, 2],
    },
  },
  'PETG Refill': {
    material: 'PETG', type: 'Refill',
    url: 'https://store.anycubic.com/products/petg-refill',
    density: 1.23, nozzle: [230, 250], bed: [60, 70], drying: [55, 65], hours: [6, 8],
    speed: [50, 250], flow: 12, minNozzle: 0.2,
  },
  'PETG-CF': {
    material: 'PETG', type: 'CF',
    url: 'https://store.anycubic.com/products/petg-cf-filament',
    datasheet: 'https://cdn.shopify.com/s/files/1/0245/5519/2380/files/ANYCUBIC_TDS_PETG-CF_V3.0.pdf?v=1773715720',
    density: 1.32, nozzle: [240, 270], bed: [65, 70], drying: [60, 65], hours: [6, 8],
    flow: 11, minNozzle: 0.4, nozzleMaterial: 'Acier trempé',
    properties: {
      melting: 221, vicat: 74, heatDeflection: 67,
      tensile: [54, 2], elongation: [12, 1], bending: [88, 2], impact: [60, 4],
    },
  },
  'PETG Translucent': {
    material: 'PETG', type: 'Translucent',
    url: 'https://store.anycubic.com/products/petg-filament-translucent',
    datasheet: 'https://cdn.shopify.com/s/files/1/0698/1235/5357/files/ANYCUBIC_TDS_PETG_V3.0.pdf?v=1757584046',
    density: 1.23, nozzle: [230, 250], bed: [60, 70], drying: [55, 65], hours: [6, 8],
    speed: [50, 250], flow: 12,
  },
  ABS: {
    material: 'ABS', type: 'Basic',
    url: 'https://store.anycubic.com/products/abs-filament',
    datasheet: 'https://cdn.shopify.com/s/files/1/0685/7578/9245/files/ANYCUBIC_TDS_ABS_V3.0.pdf?v=1757562279',
    density: 1.05, nozzle: [240, 280], bed: [80, 100], drying: [70, 80], hours: [8, 12],
    speed: [50, 150], flow: 15,
    // Propriétés de la fiche technique ABS v3.0 (valeurs « typiques » sans tolérance publiée, X-Y). Fusion : « / » dans la fiche.
    properties: {
      glassTransition: 105, vicat: 95, heatDeflection: 85,
      tensile: 34, elongation: 11, bending: 63, impact: 40,
    },
  },
  ASA: {
    material: 'ASA', type: 'Basic',
    url: 'https://store.anycubic.com/products/asa-filament',
    datasheet: 'https://cdn.shopify.com/s/files/1/0245/5519/2380/files/ANYCUBIC_TDS_ASA_V3.0.pdf?v=1758535865',
    density: 1.07, nozzle: [255, 275], bed: [80, 100], drying: [70, 80], hours: [8, 12],
    speed: [50, 100], flow: 12,
    // Propriétés de la fiche technique ASA v3.0 (valeurs « typiques » sans tolérance publiée, X-Y). Fusion : « / » dans la fiche.
    properties: {
      glassTransition: 103, vicat: 95, heatDeflection: 90,
      tensile: 41, elongation: 15, bending: 62, impact: 36,
    },
  },
  'TPU 95A': {
    material: 'TPU', type: '95A',
    url: 'https://store.anycubic.com/products/tpu-filament',
    datasheet: 'https://cdn.shopify.com/s/files/1/0685/7578/9245/files/ANYCUBIC_TDS_TPU_V3.0.pdf?v=1757560611',
    density: 1.23, nozzle: [195, 230], bed: [50, 60], drying: [70, 80], hours: [8, 12],
    speed: [50, 150], flow: 3.2,
    // Propriétés de la fiche technique TPU v3.0 (valeurs « typiques » sans tolérance publiée, X-Y), telles que publiées.
    // Absents de la fiche (« / » ou « NA ») : transition vitreuse, Vicat, choc Izod.
    properties: {
      melting: 145.1, heatDeflection: 52,
      tensile: 34.4, elongation: 697, bending: 4.26,
    },
  },
  'TPU 68D': {
    material: 'TPU', type: '68D',
    url: 'https://store.anycubic.com/products/tpu-68d',
    datasheet: 'https://cdn.shopify.com/s/files/1/0245/5519/2380/files/ANYCUBIC_TDS_TPU_for_ACE_V3.0_2.pdf?v=1780294462',
    density: 1.26, nozzle: [210, 250], bed: [35, 60], drying: [65, 75], hours: [6, 8],
    speed: [40, 250], minNozzle: 0.4,
    // La page fabricant confirme que « TPU for ACE » est l’autre nom du TPU 68D.
    properties: {
      melting: 183,
      tensile: [23.5, 0.5], elongation: [650, 20], impact: [132, 4],
    },
  },
  PVA: {
    material: 'PVA', type: 'Basic',
    url: 'https://store.anycubic.com/products/pva',
    datasheet: 'https://cdn.shopify.com/s/files/1/0245/5519/2380/files/ANYCUBIC_TDS_PVA_V3.0.pdf?v=1795144399',
    density: 1.25, nozzle: [220, 240], bed: [35, 65], drying: [75, 85], hours: [8, 12],
    minNozzle: 0.4,
  },
  'PA6-CF': {
    material: 'PA6', type: 'CF',
    url: 'https://store.anycubic.com/products/pa6-cf',
    datasheet: 'https://cdn.shopify.com/s/files/1/0245/5519/2380/files/ANYCUBIC_TDS_PA6-CF_V3.0.pdf?v=1785920630',
    density: 1.17, nozzle: [260, 300], bed: [40, 110], drying: [90, 100], hours: [8, 12],
    minNozzle: 0.4, nozzleMaterial: 'Acier trempé',
    propertiesCondition: 'Éprouvettes recuites à 100 °C pendant 16 h. Les valeurs mécaniques sont mesurées à l’état sec.',
    properties: {
      vicat: 220, heatDeflection: 215,
      tensile: [112, 5], elongation: [3, 0.5], bending: [165, 5], impact: [26, 1.5],
    },
  },
  'PET-CF': {
    material: 'PET', type: 'CF',
    url: 'https://store.anycubic.com/products/pet-cf',
    datasheet: 'https://cdn.shopify.com/s/files/1/0983/5354/5535/files/TDS.pdf?v=1785402913',
    nozzle: [260, 290], bed: [80, 100],
    propertiesCondition: 'Éprouvettes recuites à 100 °C pendant 8 h.',
    properties: {
      vicat: 231, heatDeflection: 188,
      tensile: [115, 3], elongation: [5, 2], bending: [188, 5], impact: [35, 3],
    },
  },
  PC: {
    material: 'PC', type: 'Basic',
    url: 'https://store.anycubic.com/products/pc-filament',
    datasheet: 'https://cdn.shopify.com/s/files/1/0245/5519/2380/files/ANYCUBIC_TDS_PC__V3.0.pdf?v=1762426947',
    density: 1.2, nozzle: [270, 290], bed: [100, 120], drying: [80, 80], hours: [8, 12],
    flow: 12, minNozzle: 0.2,
    properties: {
      melting: 230, vicat: 122, heatDeflection: 110,
      tensile: [65, 6], elongation: [9, 4], bending: [105, 10], impact: [30, 12],
    },
  },
};

// Pages de la boutique consultées pour les références dont la teinte ou la finition manquait.
const colorSources = {
  basic: 'https://store.anycubic.com/products/pla-filament',
  carbon: 'https://store.anycubic.com/products/pla-cf-filament',
  marble: 'https://store.anycubic.com/products/pla-marble',
  galaxy: 'https://store.anycubic.com/products/pla-galaxy',
  glow: 'https://store.anycubic.com/products/pla-glow',
  matte: 'https://store.anycubic.com/products/matte-pla-filament',
  highSpeed: 'https://store.anycubic.com/products/high-speed-pla-filament',
};

// Les références communautaires restent distinctes des associations RFID validées.
export const communityFilamentVariants = [
  {profile: 'PLA Basic', color: 'Black', sku: 'AHPLBK-107', id: 560, approximateHex: '#212721', colorSource: colorSources.basic},
  {profile: 'PLA Basic', color: 'Brown', sku: 'AHPLBR-107', id: 2830, approximateHex: '#927968', colorSource: colorSources.basic},
  {profile: 'PLA-CF', color: 'Black', sku: 'HPFBK-101', id: 24562, hex: '#212322', colorSource: colorSources.carbon},
  {profile: 'PLA-CF', color: 'Fish Scale White', sku: 'HPFFW-101', id: 24563, hex: '#BFBFC3', colorSource: colorSources.carbon},
  {profile: 'PLA-CF', color: 'Jade Green', sku: 'HPFJG-101', id: 24564, hex: '#18332F', colorSource: colorSources.carbon},
  {profile: 'PLA Marble', color: 'Marble White', sku: 'AHLSMW-101', id: 15191, hex: '#EFF0F1', finish: 'marble', colorSource: colorSources.marble},
  {profile: 'PLA-CF', color: 'Cowboy Blue', sku: 'HPFCU-101', id: 24560, hex: '#6987BC', colorSource: colorSources.carbon},
  {profile: 'PLA-CF', color: 'Lava Grey', sku: 'HPFLR-101', id: 24561, hex: '#4E5055', colorSource: colorSources.carbon},
  {profile: 'PLA-CF', color: 'Vintage Red', sku: 'HPFVR-101', id: 24559, hex: '#862633', colorSource: colorSources.carbon},
  {profile: 'PLA Galaxy', color: 'Galaxy Blue', sku: 'AHXKGL-101', id: 14091, hex: '#1F2A44', finish: 'galaxy', colorSource: colorSources.galaxy},
  {profile: 'PLA Glow', color: 'White (Blue Glow)', sku: 'AHFGBL-101', id: 25687, approximateHex: '#FFFFFF', finish: 'glow-blue', halo: '#00AEEF', colorSource: colorSources.glow},
  {profile: 'PLA Glow', color: 'White (Green Glow)', sku: 'AHFGGR-101', id: 19120, approximateHex: '#FFFFFF', finish: 'glow-green', halo: '#63DA69', colorSource: colorSources.glow},
  {profile: 'PLA Marble', color: 'Brick Red', sku: 'AHLSBR-101', id: 16993, hex: '#9D4815', finish: 'marble', colorSource: colorSources.marble},
  {profile: 'PLA Matte', color: 'Apple Green', sku: 'AHYGAG-101', id: 23810, hex: '#B9E972', finish: 'matte', colorSource: colorSources.matte},
  {profile: 'PLA Matte', color: 'Bone White', sku: 'AHYGOW-101', id: 24820, hex: '#EFEDE3', finish: 'matte', colorSource: colorSources.matte},
  {profile: 'PLA Matte', color: 'Caramel', sku: 'AHYGCA-101', id: 22878, hex: '#C4A981', finish: 'matte', colorSource: colorSources.matte},
  {profile: 'PLA Matte', color: 'Chocolate Brown', sku: 'AHYGBC-101', id: 26549, hex: '#746759', finish: 'matte', colorSource: colorSources.matte},
  {profile: 'PLA Matte', color: 'Dark Blue', sku: 'AHYGRB-101', id: 23506, hex: '#375172', finish: 'matte', colorSource: colorSources.matte},
  {profile: 'PLA Matte', color: 'Dark Brown', sku: 'AHYGRO-101', id: 26548, hex: '#A38E80', finish: 'matte', colorSource: colorSources.matte},
  {profile: 'PLA Matte', color: 'Dark Green', sku: 'AHYGDG-101', id: 24819, hex: '#68724D', finish: 'matte', colorSource: colorSources.matte},
  {profile: 'PLA Matte', color: 'Desert Tan', sku: 'AHYGDT-101', id: 23026, hex: '#DCCAA9', finish: 'matte', colorSource: colorSources.matte},
  {profile: 'PLA Matte', color: 'Ice Blue', sku: 'AHYGIB-101', id: 5539, hex: '#8AD8ED', finish: 'matte', colorSource: colorSources.matte},
  {profile: 'PLA Matte', color: 'Latte Brown', sku: 'AHYGAB-101', id: 23021, hex: '#E2C6A5', finish: 'matte', colorSource: colorSources.matte},
  {profile: 'PLA Matte', color: 'Black', sku: 'AHYGBK-101', id: 7036, hex: '#484A49', finish: 'matte', colorSource: colorSources.matte},
  {profile: 'PLA Matte', color: 'Grey', sku: 'AHYGGE-101', id: 11925, hex: '#8E939B', finish: 'matte', colorSource: colorSources.matte},
  {profile: 'PLA High Speed', color: 'Bright White', sku: 'AHHSBW-101', id: 160, hex: '#F1F0ED', colorSource: colorSources.highSpeed},
  {profile: 'PLA High Speed', color: 'Pearl Black', sku: 'AHHSBK-102', id: 7324, hex: '#212721', colorSource: colorSources.highSpeed},
  {profile: 'PLA High Speed', color: 'Purple Opulence', sku: 'AHHSPO-102', id: 5969, hex: '#695FA2', colorSource: colorSources.highSpeed},
  {profile: 'PLA High Speed', color: 'Strawberry Pink', sku: 'AHHSSP-102', id: 4035, hex: '#F88192', colorSource: colorSources.highSpeed},
  {profile: 'PLA High Speed', color: 'Texture Grey', sku: 'AHHSGY-102', id: 5973, hex: '#75787B', colorSource: colorSources.highSpeed},
  {profile: 'PLA High Speed', color: 'Vibrant Orange', sku: 'AHHSVO-102', id: 17074, hex: '#FF7338', colorSource: colorSources.highSpeed},
  {profile: 'PLA High Speed', color: 'Vibrant Yellow', sku: 'AHHSVY-103', id: 5970, hex: '#FDDB27', colorSource: colorSources.highSpeed},
];

// Les régions qui partagent le même SKU désignent une seule variante de la boutique Anycubic.
export const officialPlaBasicVariants = [
  {"profile": "PLA Basic", "sku": "AHPLCL-105", "color": "Clear", "weight": 1000, "url": "https://eu.anycubic3d.com/products/pla-filament", "finish": "clear", "colorSource": colorSources.basic},
  {"profile": "PLA Basic", "sku": "AHPLGY-105", "color": "Texture Grey", "weight": 1000, "url": "https://eu.anycubic3d.com/products/pla-filament", "hex": "#75787B"},
  {"profile": "PLA Basic", "sku": "AHPLBW-105", "color": "White", "weight": 1000, "url": "https://uk.anycubic.com/products/pla-filament", "hex": "#EFF0F1"},
  {"profile": "PLA Basic", "sku": "AHPLBW-106", "color": "White", "weight": 1000, "url": "https://eu.anycubic3d.com/products/pla-filament", "hex": "#EFF0F1"},
  {"profile": "PLA Basic", "sku": "HPL18-106", "color": "Tropical Turquoise", "weight": 1000, "url": "https://uk.anycubic.com/products/pla-filament", "hex": "#009CBD"},
  {"profile": "PLA Basic", "sku": "AHPLBW-107", "color": "White", "productId": 43845685149858, "hex": "#EFF0F1", "weight": 1000},
  {"profile": "PLA Basic", "sku": "AHPLBK-105", "color": "Black", "productId": 41189469618338, "hex": "#212721", "weight": 1000},
  {"profile": "PLA Basic", "sku": "AHPLGY-107", "color": "Texture Grey", "productId": 46444260622498, "hex": "#75787B", "weight": 1000},
  {"profile": "PLA Basic", "sku": "AHPLRR-105", "color": "Red", "productId": 41189469421730, "hex": "#CE3845", "weight": 1000},
  {"profile": "PLA Basic", "sku": "AHPLTE-107", "color": "Texture Red", "productId": 46554829586594, "hex": "#EF3340", "weight": 1000},
  {"profile": "PLA Basic", "sku": "AHPLLB-105", "color": "Beige", "productId": 45080532549794, "hex": "#D4B996", "weight": 1000},
  {"profile": "PLA Basic", "sku": "AHPLMP-107", "color": "Mia Pink", "productId": 46554829193378, "hex": "#FAD6C6", "weight": 1000},
  {"profile": "PLA Basic", "sku": "AHPLMH-107", "color": "Mia White", "productId": 46554829062306, "hex": "#F1E9E0", "weight": 1000},
  {"profile": "PLA Basic", "sku": "AHPLDB-105", "color": "Blue", "productId": 41189469225122, "hex": "#003594", "weight": 1000},
  {"profile": "PLA Basic", "sku": "HPL18-107", "color": "Tropical Turquoise", "productId": 46683407909026, "weight": 1000, "approximateHex": "#0DA4E1", "colorSource": colorSources.basic},
  {"profile": "PLA Basic", "sku": "AHPLVY-105", "color": "Yellow", "productId": 43895979671714, "hex": "#F3E500", "weight": 1000},
  {"profile": "PLA Basic", "sku": "HPL19-106", "color": "Spring Leaf", "productId": 46683407843490, "weight": 1000, "approximateHex": "#7EAB4C", "colorSource": colorSources.basic},
  {"profile": "PLA Basic", "sku": "HPL19-107", "color": "Spring Leaf", "productId": 46683407777954, "weight": 1000, "approximateHex": "#7EAB4C", "colorSource": colorSources.basic},
  {"profile": "PLA Basic", "sku": "AHPLCG-105", "color": "Green", "productId": 41312782876834, "hex": "#009639", "weight": 1000},
  {"profile": "PLA Basic", "sku": "AHPLOG-107", "color": "Olive Green", "productId": 46554829324450, "hex": "#658946", "weight": 1000},
  {"profile": "PLA Basic", "sku": "AHPLVO-105", "color": "Orange", "productId": 43895979638946, "hex": "#FF7F32", "weight": 1000},
  {"profile": "PLA Basic", "sku": "AHPLCL-107", "color": "Clear", "productId": 41189469028514, "weight": 1000, "finish": "clear", "colorSource": colorSources.basic},
  {"profile": "PLA Basic", "sku": "AHPLPO-105", "color": "Purple", "productId": 41312782647458, "hex": "#6A6DCD", "weight": 1000},
  {"profile": "PLA Basic", "sku": "AHPLCY-105", "color": "Cyan", "productId": 45267277807778, "hex": "#23A3C7", "weight": 1000},
  {"profile": "PLA Basic", "sku": "HPL17-107", "color": "Interstellar Violet", "productId": 46683408171170, "weight": 1000, "approximateHex": "#595D8D", "colorSource": colorSources.basic},
  {"profile": "PLA Basic", "sku": "AHPLBR-105", "color": "Brown", "productId": 45267277742242, "hex": "#927968", "weight": 1000},
  {"profile": "PLA Basic", "sku": "AHPLGE-106", "color": "Grey", "productId": 45618360189090, "hex": "#B1B3B3", "weight": 1000},
  {"profile": "PLA Basic", "sku": "AHPLLE-107", "color": "Light Grey", "productId": 46554829455522, "hex": "#DAD9DB", "weight": 1000},
  {"profile": "PLA Basic", "sku": "AHPLBY-107", "color": "Blue Grey", "productId": 47279132180642, "hex": "#768692", "weight": 1000},
  {"profile": "PLA Basic", "sku": "AHPLSP-105", "color": "Pink", "productId": 43895979704482, "hex": "#FF8DA1", "weight": 1000},
  {"profile": "PLA Basic", "sku": "AHPLMG-105", "color": "Magenta", "productId": 45267277709474, "hex": "#CF4F80", "weight": 1000},
  {"profile": "PLA Basic", "sku": "AHPLBZ-105", "color": "Bronze", "productId": 45267277775010, "hex": "#7C4D3A", "weight": 1000},
  {"profile": "PLA Basic", "sku": "AHPLSL-105", "color": "Texture Silver", "productId": 41189470011554, "hex": "#8A8D8F", "weight": 1000},
  {"profile": "PLA Basic", "sku": "AHPLGD-107", "color": "Gold", "productId": 46554829717666, "hex": "#FFB81C", "weight": 1000},
  {"profile": "PLA Basic", "sku": "HPL16-108", "color": "Peach Pink", "productId": 46683408040098, "hex": "#FFC196", "weight": 1000},
];

/** Donne la priorité au code publié et réserve les hachures aux références sans indice. */
export function filamentSwatchAppearance({hex, approximateHex, finish, halo} = {}) {
  const color = hex ?? approximateHex;
  return {color, approximate: !hex && Boolean(approximateHex), finish: finish ?? (color ? 'solid' : 'unknown'), halo};
}
