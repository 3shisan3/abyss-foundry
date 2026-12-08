/**
 * 深渊热泉 — 管道、热泉部件与生态遗物石板模块
 */

export const CONDUITS = {
  pipe: {
    id: 'pipe',
    name: '生态导管',
    cost: 10,
    unlockLayer: 1,
    sprite: 'part_pipe_node',
    accent: '#38bdf8',
    canBridgeRock: false,
    neighborYieldBonus: 0,
    passThroughMultiplier: 1.0,
    desc: '自动连通四邻生物与热泉口，远距离输送任意代谢物，打破热泉口空间限制。',
    shortRule: '输送任意代谢物',
  },
  pump: {
    id: 'pump',
    name: '增压分流泵',
    cost: 38,
    unlockLayer: 1,
    sprite: 'part_pump',
    accent: '#22d3ee',
    canBridgeRock: false,
    neighborYieldBonus: 0.25,
    passThroughMultiplier: 1.08,
    desc: '兼具导管功能，额外为上下左右相邻的所有运转生物提供 +25% 代谢产能。',
    shortRule: '导管 + 四邻产能+25%',
  },
  catalyst: {
    id: 'catalyst',
    name: '催化浓缩阀',
    cost: 55,
    unlockLayer: 1,
    sprite: 'part_catalyst',
    accent: '#fbbf24',
    canBridgeRock: true,
    neighborYieldBonus: 0.1,
    passThroughMultiplier: 1.35,
    desc: '可架设在岩脊之上跨障导流！途经此阀的代谢链下游产能额外 +35%。',
    shortRule: '跨岩导流 + 下游+35%',
  },
  collector: {
    id: 'collector',
    name: '热泉聚能槽',
    cost: 68,
    unlockLayer: 1,
    sprite: 'part_collector',
    accent: '#a78bfa',
    canBridgeRock: false,
    neighborYieldBonus: 0.18,
    passThroughMultiplier: 1.15,
    sporeBonus: 8,
    desc: '收集周边生态代谢余热，四邻生物产能 +18%，且每拍额外产出 +8 生物孢子。',
    shortRule: '四邻+18% + 额外孢子',
  },
};

export const CONDUIT_ORDER = ['pipe', 'pump', 'catalyst', 'collector'];

/**
 * 回合间三选一：生态石板 / 深海遗物构筑
 */
export const RELICS = [
  {
    id: 'sulfur_slab',
    name: '硫磺共鸣石板',
    tag: '初级增幅',
    icon: 'l1_relic',
    desc: '所有「硫菌管虫」与「熔岩蠕虫」代谢产能 +45%，并额外产出 +3 孢子/拍。',
    effect: { tier1YieldMult: 0.45, tier1SporeAdd: 3 },
  },
  {
    id: 'lumen_prism',
    name: '磷光折射棱镜',
    tag: '中阶催化',
    icon: 'meta_lumen',
    desc: '「蓝磷水螅」与「热泉赤蟹」产能 +35%，并允许每个生产者多供养 +1 只下游生物。',
    effect: { midYieldMult: 0.35, extraConsumers: 1 },
  },
  {
    id: 'chain_crown',
    name: '深海共生环',
    tag: '食物链倍率',
    icon: 'ic_star',
    desc: '当场上存在 ≥3 阶完整食物链时，全局产能额外 +30%。',
    effect: { chain3GlobalBonus: 0.30 },
  },
  {
    id: 'pressure_overdrive',
    name: '高压导管核心',
    tag: '管道强化',
    icon: 'part_pump',
    desc: '「增压分流泵」与「催化浓缩阀」的增益效果翻倍，建造管道费用减半。',
    effect: { conduitBoostMult: 2.0, pipeDiscount: 0.5 },
  },
  {
    id: 'spore_bloom',
    name: '孢子温床囊',
    tag: '扩张经济',
    icon: 'meta_biomat',
    desc: '立即获得 +90 生物孢子，且此后每回合开始额外获得 +45 孢子补给。',
    effect: { instantSpores: 90, roundSporeBonus: 45 },
  },
  {
    id: 'thermal_surge',
    name: '地热脉动节律',
    tag: '代谢加速',
    icon: 'ic_power',
    desc: '全局生态代谢节拍加快 +20%，每回合倒计时额外延长 +6 秒。',
    effect: { tickRateBonus: 0.2, extraRoundTime: 6 },
  },
  {
    id: 'apex_frenzy',
    name: '深渊捕食本能',
    tag: '高阶爆发',
    icon: 'meta_essence',
    desc: '「幽光乌贼」与「深海冥鳐」产能 +55%，且建造成本降低 20%。',
    effect: { apexYieldMult: 0.55, apexDiscount: 0.2 },
  },
  {
    id: 'vent_fissure',
    name: '热泉裂隙扩孔',
    tag: '地质改造',
    icon: 'part_vent_cap',
    desc: '在当前海床随机激活 1 个新的热泉口，并立即回复 +50 孢子。',
    effect: { addVent: 1, instantSpores: 50 },
  },
  {
    id: 'chitin_forge',
    name: '赤蟹热熔炉',
    tag: '热核转化',
    icon: 'meta_chitin',
    desc: '每只运转中的「热泉赤蟹」为全图所有生物提供 +8% 叠加产能。',
    effect: { perCrabGlobalBonus: 0.08 },
  },
];
