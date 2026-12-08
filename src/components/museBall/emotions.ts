/**
 * All 32 expressions from the original grok-ball engine
 * (MIT, github.com/TyCoding/grok-ball). Pure data: the SVG renderer maps
 * these parameters onto react-native-svg primitives.
 */
export type EmotionGroup = 'life' | 'emotion' | 'agent' | 'custom';

export type EmotionEyeSide = {
  open?: number;
  x?: number;
  y?: number;
  lookX?: number;
  lookY?: number;
  scaleX?: number;
  scaleY?: number;
  rotate?: number;
};

export type EmotionAnim = {
  target: string;
  prop: string;
  type: string;
  amp?: number;
  period?: number;
  phase?: number;
  interval?: number;
  dur?: number;
  phaseMs?: number;
  speed?: number;
  decay?: number;
};

export type EmotionBody = {
  x?: number;
  y?: number;
  scale?: number;
  rotate?: number;
  breathe?: number;
  color?: string;
  zzz?: number;
  orbit?: number;
  ribbons?: number;
  confetti?: number;
};

export type Emotion = {
  id: string;
  name: string;
  group: EmotionGroup;
  desc: string;
  transition: number;
  /** 0..1 eyelid openness preset declared by some states. */
  openness?: number;
  /** [minMs, maxMs] blink cadence, or null to disable automatic blinking. */
  blinkMs?: [number, number] | null;
  /** Whether the eyes track the pointer for this state. */
  gaze?: boolean;
  body: EmotionBody;
  eyes: { both?: EmotionEyeSide; left?: EmotionEyeSide; right?: EmotionEyeSide };
  anims: EmotionAnim[];
};

export const EMOTIONS: Emotion[] = [
  {"id":"00","name":"睡眠","group":"life","desc":"闭眼成细线，右上角 zzz 缓缓飘起，头微垂，只剩缓慢呼吸","openness":0.08,"blinkMs":null,"transition":900,"body":{"y":4,"rotate":-2,"breathe":0.018,"color":"#EEEBE4","zzz":1},"eyes":{"both":{"y":4,"lookY":2}},"anims":[{"target":"eyes","prop":"y","type":"sine","amp":1.2,"period":3600}]},
  {"id":"01","name":"唤醒","group":"life","desc":"从闭合眼环缓缓睁开，先揉眼似的眨两下，随后进入待机","blinkMs":null,"transition":320,"body":{},"eyes":{},"anims":[]},
  {"id":"02","name":"待机放空","group":"life","desc":"左看看、右看看，目光在两侧各停留片刻，偶尔自旋甩彩带 / 弹跳","blinkMs":[6000,14000],"transition":700,"body":{"breathe":0.012},"eyes":{},"anims":[{"target":"eyes","prop":"lookX","type":"glance","amp":10,"period":4800},{"target":"eyes","prop":"lookY","type":"sine","amp":2,"period":4100,"phase":1.1}]},
  {"id":"03","name":"好奇","group":"life","desc":"圆睁 / 平静 / 扫视眼环快速轮换，头微倾，目光轻轻打量","blinkMs":[2500,5500],"transition":420,"body":{"rotate":4,"breathe":0.01},"eyes":{"both":{"lookY":-1}},"anims":[{"target":"eyes","prop":"lookX","type":"sine","amp":2.4,"period":2800}]},
  {"id":"04","name":"发呆","group":"life","desc":"半闭眼环慢轮换，双眼各望各的，偶尔弹跳提神","blinkMs":[4000,8000],"transition":800,"body":{"rotate":-3,"breathe":0.008},"eyes":{"left":{"lookX":-4,"lookY":2},"right":{"lookX":5,"lookY":-1}},"anims":[{"target":"eyes","prop":"lookX","type":"sine","amp":3,"period":6800}]},
  {"id":"05","name":"加载苏醒","group":"life","desc":"双眼缓慢交替亮起，像系统正在逐项初始化","blinkMs":null,"transition":480,"body":{},"eyes":{},"anims":[{"target":"left","prop":"open","type":"blink","interval":1600,"dur":700},{"target":"right","prop":"open","type":"blink","interval":1600,"dur":700,"phaseMs":800},{"target":"eyes","prop":"scale","type":"pulse","amp":0.04,"period":1600}]},
  {"id":"06","name":"休眠","group":"life","desc":"困倦眼环 + 半开合，几乎静止，只剩极弱的呼吸起伏","openness":0.4,"blinkMs":null,"transition":1200,"body":{"y":6,"scale":0.98,"rotate":-1,"breathe":0.005,"color":"#EBE8E1"},"eyes":{"both":{"y":5}},"anims":[]},
  {"id":"07","name":"抖动唤醒","group":"life","desc":"整球轻颤，闭合眼环交错睁开，随后进入待机","blinkMs":null,"transition":220,"body":{"breathe":0.004},"eyes":{},"anims":[{"target":"body","prop":"x","type":"jitter","amp":4.5,"speed":10,"decay":1600},{"target":"body","prop":"rotate","type":"jitter","amp":3,"speed":8,"decay":1600}]},
  {"id":"10","name":"开心","group":"emotion","desc":"笑眼轮换，目光下看看、上看看，身体轻快起伏，偶尔自旋甩彩带","blinkMs":[2500,5000],"transition":380,"body":{"y":-3,"breathe":0.014,"color":"#F6EFE4"},"eyes":{"both":{"y":-3}},"anims":[{"target":"eyes","prop":"lookY","type":"glance","amp":6,"period":3000},{"target":"body","prop":"y","type":"sine","amp":2.2,"period":1400}]},
  {"id":"11","name":"疑惑","group":"emotion","desc":"斜眼环轮换，头微倾，一眼放大一眼收小","blinkMs":[2800,5500],"transition":420,"body":{"rotate":-8,"breathe":0.008},"eyes":{"left":{"y":-4,"scaleX":1.1,"scaleY":1.1},"right":{"y":3,"scaleX":0.9,"scaleY":0.9,"lookX":3}},"anims":[{"target":"body","prop":"rotate","type":"sine","amp":1.4,"period":3200}]},
  {"id":"12","name":"失落","group":"emotion","desc":"困倦 / 闭合眼环慢轮换，眼睛下沉，目光低垂","blinkMs":[4000,8000],"transition":820,"body":{"y":5,"rotate":-4,"breathe":0.007,"color":"#EDEAE3"},"eyes":{"both":{"y":8,"scaleX":0.88,"scaleY":0.88,"lookY":4}},"anims":[{"target":"eyes","prop":"y","type":"sine","amp":1.6,"period":3600}]},
  {"id":"13","name":"惊讶","group":"emotion","desc":"双眼瞬间放大到 1.45 倍再回稳，身体轻抬定住","blinkMs":[1800,3500],"transition":180,"body":{"y":-4,"scale":1.03,"breathe":0.006},"eyes":{"both":{"scaleX":1.14,"scaleY":1.14,"y":-2,"lookY":-2}},"anims":[]},
  {"id":"14","name":"害羞","group":"emotion","desc":"目光躲向一侧，脸颊在一秒多里渐渐泛起粉色","blinkMs":[3000,6000],"transition":560,"body":{"rotate":6,"breathe":0.012,"color":"#F4D3D0"},"eyes":{"both":{"y":4,"lookX":8,"lookY":3}},"anims":[{"target":"eyes","prop":"lookX","type":"sine","amp":2,"period":2600}]},
  {"id":"15","name":"疲惫","group":"emotion","desc":"眼皮沉重半睁（低开合度 + 困倦眼环），目光下沉","openness":0.55,"blinkMs":null,"transition":900,"body":{"y":4,"rotate":-3,"breathe":0.016,"color":"#EFECE5"},"eyes":{"both":{"y":5,"lookY":3}},"anims":[{"target":"eyes","prop":"open","type":"sine","amp":0.06,"period":3400}]},
  {"id":"16","name":"专注","group":"emotion","desc":"专注眼环族轮换，双眼微微内聚，身体几乎不动","blinkMs":[2800,5500],"transition":320,"body":{"breathe":0.004},"eyes":{"left":{"x":4},"right":{"x":-4}},"anims":[]},
  {"id":"17","name":"慌张","group":"emotion","desc":"圆睁眼环高频轮换，目光乱晃，整球细颤","blinkMs":[1200,3000],"transition":200,"body":{"breathe":0.006},"eyes":{},"anims":[{"target":"eyes","prop":"lookX","type":"jitter","amp":6,"speed":11},{"target":"eyes","prop":"lookY","type":"jitter","amp":4,"speed":9},{"target":"body","prop":"x","type":"jitter","amp":1.6,"speed":8}]},
  {"id":"18","name":"无奈","group":"emotion","desc":"斜眼环轮换，头一歪，双眼翻向斜上方","blinkMs":[4500,8000],"transition":560,"body":{"rotate":10,"y":2,"breathe":0.01},"eyes":{"both":{"lookX":7,"lookY":-8}},"anims":[{"target":"eyes","prop":"lookY","type":"sine","amp":1.6,"period":3000},{"target":"body","prop":"y","type":"sine","amp":1.2,"period":3000}]},
  {"id":"19","name":"满意","group":"emotion","desc":"目光正视前方，双眼有节奏地上下点动，如同点头认可","blinkMs":[3500,7000],"transition":580,"body":{"breathe":0.012,"color":"#F5EFE6"},"eyes":{},"anims":[{"target":"eyes","prop":"y","type":"sine","amp":5,"period":1050},{"target":"body","prop":"y","type":"sine","amp":1.6,"period":1050,"phase":0.6}]},
  {"id":"20","name":"困惑","group":"emotion","desc":"两眼大小不一，斜眼环轮换，注视方向对不齐","blinkMs":[2800,5500],"transition":480,"body":{"rotate":-5,"breathe":0.008},"eyes":{"left":{"scaleX":1.16,"scaleY":1.16,"y":-3,"lookX":-3},"right":{"scaleX":0.8,"scaleY":0.8,"y":4,"lookX":5}},"anims":[{"target":"left","prop":"lookX","type":"sine","amp":2.5,"period":3200},{"target":"right","prop":"lookX","type":"sine","amp":2.5,"period":3200,"phase":1.6}]},
  {"id":"21","name":"生气","group":"emotion","desc":"怒目圆睁，脸色在 0.25s 内迅速涨红并保持，身体细微发抖","blinkMs":[3500,7000],"transition":260,"body":{"y":1,"breathe":0.004,"color":"#E4574A"},"eyes":{},"anims":[{"target":"body","prop":"x","type":"jitter","amp":1.1,"speed":7}]},
  {"id":"30","name":"思考中","group":"agent","desc":"思考眼环轮换，目光在上方巡回，一条彩带在头顶水平环绕","blinkMs":[3500,7000],"transition":480,"body":{"rotate":-3,"breathe":0.01,"orbit":1},"eyes":{"both":{"lookY":-6,"y":-2}},"anims":[{"target":"eyes","prop":"lookX","type":"sine","amp":9,"period":2600}]},
  {"id":"31","name":"接收任务","group":"agent","desc":"轻轻眨一下并放大，像点头确认收到","blinkMs":null,"transition":220,"body":{"breathe":0.008},"eyes":{},"anims":[]},
  {"id":"32","name":"处理中忙碌","group":"agent","desc":"专注眼环轮换，目光小幅循环往复","blinkMs":[2800,5500],"transition":360,"body":{"breathe":0.008},"eyes":{},"anims":[{"target":"eyes","prop":"lookX","type":"sine","amp":6,"period":1200},{"target":"eyes","prop":"lookY","type":"sine","amp":4,"period":900,"phase":0.8}]},
  {"id":"33","name":"任务完成","group":"agent","desc":"笑眼轮换 + 自旋甩彩带 + 撒花庆祝","blinkMs":[2200,4500],"transition":240,"body":{"ribbons":1,"confetti":0.95},"eyes":{"both":{"y":-3}},"anims":[]},
  {"id":"34","name":"出错","group":"agent","desc":"圆睁眼环，脸色红白两色急促闪动，最后定格在警示红","blinkMs":null,"transition":220,"body":{"rotate":-6,"color":"#E25B5B"},"eyes":{"left":{"y":-3,"rotate":-6},"right":{"y":4,"rotate":8}},"anims":[{"target":"eyes","prop":"lookX","type":"jitter","amp":1.4,"speed":8,"decay":800}]},
  {"id":"35","name":"等待输入","group":"agent","desc":"聆听眼环轮换，目光轻轻上下扫读","blinkMs":[3000,7000],"transition":480,"body":{"breathe":0.01},"eyes":{},"anims":[{"target":"eyes","prop":"lookY","type":"sine","amp":6,"period":2200}]},
  {"id":"36","name":"联网加载","group":"agent","desc":"左右眼轮流眨，像信号在两端来回跳","blinkMs":null,"transition":380,"body":{},"eyes":{},"anims":[{"target":"left","prop":"open","type":"blink","interval":1200,"dur":380},{"target":"right","prop":"open","type":"blink","interval":1200,"dur":380,"phaseMs":600},{"target":"eyes","prop":"lookX","type":"sine","amp":2,"period":2400}]},
  {"id":"37","name":"复述回忆","group":"agent","desc":"聆听眼环慢轮换，目光飘向上方翻检记忆","blinkMs":null,"transition":780,"body":{"rotate":-2,"breathe":0.009},"eyes":{"both":{"lookY":-9,"lookX":3,"y":-3}},"anims":[{"target":"eyes","prop":"lookY","type":"sine","amp":2.4,"period":4000}]},
  {"id":"38","name":"拒绝/受限","group":"agent","desc":"斜眼下压，进入时连续摇头，明确表示不行","openness":0.6,"blinkMs":[4500,8000],"transition":380,"body":{"y":2,"rotate":-2,"color":"#EFE8E4"},"eyes":{"both":{"lookY":3,"y":2}},"anims":[]},
  {"id":"39","name":"输出回复","group":"agent","desc":"扫读眼环轮换，随输出节奏轻微缩放","blinkMs":null,"transition":360,"body":{"breathe":0.008},"eyes":{"both":{"y":-2}},"anims":[{"target":"eyes","prop":"scale","type":"pulse","amp":0.1,"period":680},{"target":"body","prop":"y","type":"sine","amp":1.2,"period":680}]},
  {"id":"40","name":"检索资料","group":"agent","desc":"6 组扫读眼环高速轮换（弹簧加速），目光左右快扫","blinkMs":[1600,4000],"transition":320,"body":{"breathe":0.006},"eyes":{},"anims":[{"target":"eyes","prop":"lookX","type":"scan","amp":11,"period":700}]},
  {"id":"41","name":"停止终止","group":"agent","desc":"闭合眼环，慢慢收小半闭后定格","blinkMs":null,"transition":280,"body":{"y":3,"breathe":0.004,"color":"#EBE8E2"},"eyes":{},"anims":[]}
];

export const EMOTION_BY_ID: Record<string, Emotion> = Object.fromEntries(
  EMOTIONS.map((emotion) => [emotion.id, emotion]),
);

export const EMOTION_GROUPS: Array<{ key: EmotionGroup; name: string }> = [
  { key: 'life', name: '生命周期' },
  { key: 'emotion', name: '情绪反应' },
  { key: 'agent', name: '代理状态' },
];

export function emotionById(id?: string): Emotion {
  return (id && EMOTION_BY_ID[id]) || EMOTION_BY_ID['02'];
}
