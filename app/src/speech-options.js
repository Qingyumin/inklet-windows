export const speechVoiceGroups = [
  {
    label: '中文有声书 · 经典播讲',
    voices: [
      ['zh-CN-YunxiNeural', '云希 · 清朗男声（有声书领读）'],
      ['zh-CN-YunyangNeural', '云扬 · 沉稳男声（专业书籍播讲）'],
      ['zh-CN-XiaoxiaoNeural', '晓晓 · 温润女声（文学散文朗读）'],
      ['zh-CN-YunjianNeural', '云健 · 浑厚男声（历史纪实叙事）'],
      ['zh-CN-XiaoyiNeural', '晓伊 · 清脆女声（轻快科普读物）'],
      ['zh-CN-YunxiaNeural', '云夏 · 少年清亮（轻松故事品读）'],
    ],
  },
  {
    label: '二代多语种模型 · 中英混读防拆词',
    voices: [
      ['en-US-AvaMultilingualNeural', '晓雅 Ava · 柔美多语女声（中英防拆词）'],
      ['en-US-AndrewMultilingualNeural', '云安 Andrew · 磁性多语男声（中英双语讲书）'],
      ['en-US-EmmaMultilingualNeural', '晓艾 Emma · 知性多语女声（长文连贯领读）'],
      ['en-US-BrianMultilingualNeural', '云博 Brian · 沉稳多语男声（技术说明文档）'],
    ],
  },
  {
    label: '港台人文与特色方言讲书',
    voices: [
      ['zh-TW-HsiaoChenNeural', '晓臻 · 温婉女声（台湾国语书卷风）'],
      ['zh-TW-YunJheNeural', '云哲 · 儒雅男声（台湾国语人文风）'],
      ['zh-TW-HsiaoYuNeural', '晓雨 · 清雅女声（台湾国语叙事风）'],
      ['zh-CN-liaoning-XiaobeiNeural', '晓北 · 亲切女声（东北自然讲书）'],
      ['zh-CN-shaanxi-XiaoniNeural', '晓妮 · 明朗女声（陕西特色评书）'],
      ['zh-HK-HiuMaanNeural', '晓曼 · 粤语女声（粤语文章朗读）'],
    ],
  },
];

export const speechVoices = speechVoiceGroups.flatMap(group => group.voices);

export const speechPitches = [
  ['+0Hz', '标准原声'],
  ['-3Hz', '温和舒缓（夜读/散文）'],
  ['-6Hz', '沉稳低醇（历史/长篇）'],
  ['+4Hz', '清亮明快（科普/快读）'],
];

export const speechStopModes = [
  ['continuous', '全文连读'],
  ['chapter', '读完本章停'],
  ['15', '15分钟后停'],
  ['30', '30分钟后停'],
  ['60', '60分钟后停'],
];

export const defaultSpeechVoice = 'zh-CN-YunxiNeural';
export const defaultSpeechRate = 1;
export const defaultSpeechPitch = '+0Hz';

export function renderSpeechVoiceOptions() {
  return speechVoiceGroups.map(group => `<optgroup label="${group.label}">${group.voices.map(([value, label]) => `<option value="${value}">${label}</option>`).join('')}</optgroup>`).join('');
}

export function normalizeSpeechVoice(voice) {
  return speechVoices.some(([id]) => id === voice) ? voice : defaultSpeechVoice;
}

export function normalizeSpeechRate(rate) {
  const numeric = Number(rate);
  if (!Number.isFinite(numeric)) return defaultSpeechRate;
  return Math.round(Math.max(0.75, Math.min(2, numeric)) * 20) / 20;
}

export function normalizeSpeechPitch(pitch) {
  return speechPitches.some(([id]) => id === pitch) ? pitch : defaultSpeechPitch;
}
