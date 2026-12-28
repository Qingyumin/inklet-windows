import '@fontsource/manrope/400.css';
import '@fontsource/manrope/600.css';
import '@fontsource/manrope/700.css';
import '@fontsource/literata/400.css';
import '@fontsource/literata/600.css';
import 'prosemirror-view/style/prosemirror.css';
import 'prosemirror-tables/style/tables.css';
import './inklet.css';
import { createIcons, FilePlus2, FolderOpen, FolderPlus, RefreshCw, Terminal, AlignLeft, AlignRight, ChevronRight, ChevronLeft, Pencil, ExternalLink, Save, SaveAll, Download, PanelLeftClose, PanelLeftOpen, Code2, BookOpen, Search, Settings2, Info, Focus, AlignCenter, Undo2, Redo2, Bold, Italic, Strikethrough, Heading1, Heading2, Heading3, Heading4, List, ListOrdered, Quote, ImagePlus, Table2, Sigma, Workflow, Link, Highlighter, Bookmark, X, ChevronUp, ChevronDown, Eraser, Columns2, Rows3, Trash2, FileText, MoreHorizontal, Printer, Check, ZoomIn, ZoomOut, ArrowUpRight, History, Maximize, ArrowUpToLine, CornerUpLeft, Volume2, Pause, Play, Square, SkipBack, SkipForward, Plus, Copy, Minus, Scissors } from 'lucide';
import { DocumentSession, highlightColors, minimalChange, serializeHighlights, restoreHighlights } from '../../core/document.mjs';
import { formatMarkdownTypography, computeLineDiff } from '../../core/typography.mjs';
import { RecoveryWriter } from '../../core/recovery.mjs';
import { DocumentWorkspace, createDocumentState } from '../../core/workspace.mjs';
import { shortcutCommands, shortcutFor, shortcutFromEvent, validateShortcuts, commandFromEvent } from '../../core/shortcuts.mjs';
import { LazySourceEditor } from './lazy-source-editor.js';
import { RichEditor } from './rich-editor.js';
import { ScrollSynchronizer } from './scroll-sync.js';
import { ReadingPositionTracker, resolveReadingPosition } from './reading-position.js';
import { outlineOf, imageInsertion, wordStatistics, detailedDocumentStatistics, parseDocument, formatHighlightsAsMarkdown, extractSourceHighlightSubranges, findLastRangeBySourcePos, applySmartUrlToMarkdownSelection, normalizeCodeBlockIndentation, canFormatStructuredCodeLanguage, formatStructuredCodeSnippet, shiftMarkdownSectionHeadings, moveMarkdownTaskLine, toggleMarkdownTaskDueDate, toggleMarkdownTaskListAll, formatLocalIsoDate, nextCalloutFoldModifier, renumberDocumentFootnotes, extractHeadingSectionMarkdown, formatImageAsMarkdownOrHtml, inspectDocumentExportPreflight, TABLE_SECONDARY_ACTION_CATALOG, updateRecentTableSecondaryActions, computeTableToolbarPlacement, findParentHeadingForOffset, stepHighlightNavigationIndex, computeScrollbarMarkerTicks, formatWorkspaceHighlightsAsMarkdown } from './markdown.js';
import { call, assetUrl, desktop, digest, selectDocument } from './bridge.js';
import { sample } from './sample.js';
import { codeLanguages, codeColorDefaults, codeColorLabels, codePalette, formatCodeBlockAsCollapsible, formatCodeBlockAsBlockquote, trimCodeHighlightCache } from './code-highlighting.js';
import { headingIntent } from './document-toc.js';
import { groupSearchMatches, captureSearchCursor, mapSearchCursor, resolveSearchCursor, stepSearchCursor, formatReplacement, searchWorkspaceDocuments, SEARCH_SCOPES, SEARCH_SCOPE_LABELS, nextSearchScope } from './search-engine.js';
import { renderMarkup } from './renderers.js';
import { interfaceFamilies, interfaceThemes, paperFamilies, paperThemes as themes, paneCodeColors } from './appearance.js';
import { isImagePlaceholder } from './image-references.js';
import DOMPurify from 'dompurify';
import { speechVoices, speechPitches, speechStopModes, renderSpeechVoiceOptions, defaultSpeechVoice, defaultSpeechRate, defaultSpeechPitch, normalizeSpeechVoice, normalizeSpeechRate, normalizeSpeechPitch } from './speech-options.js';
import { rankCommandPaletteItems } from './command-palette.js';

let richShareModulePromise = null;
function loadRichShare() {
  if (!richShareModulePromise) richShareModulePromise = import('./rich-share.js');
  return richShareModulePromise;
}

let smartPasteModulePromise = null;
function loadSmartPaste() {
  if (!smartPasteModulePromise) smartPasteModulePromise = import('./smart-paste.js');
  return smartPasteModulePromise;
}

function isPositionInsideCodeFenceFast(source, pos) {
  if (typeof source !== 'string' || pos <= 0) return false;
  const prefix = source.slice(0, Math.min(pos, source.length));
  const lines = prefix.split(/\r?\n/);
  let openFence = null;
  for (let i = 0; i < lines.length - 1; i++) {
    const trimmed = lines[i].trimStart();
    const match = /^(`{3,}|~{3,})/.exec(trimmed);
    if (!match) continue;
    const marker = match[1];
    if (!openFence) {
      openFence = marker;
    } else if (marker[0] === openFence[0] && marker.length >= openFence.length && /^\s*$/.test(trimmed.slice(marker.length))) {
      openFence = null;
    }
  }
  return openFence !== null;
}

const iconSet = { FilePlus2, FolderOpen, FolderPlus, RefreshCw, Terminal, AlignLeft, AlignRight, ChevronRight, ChevronLeft, Pencil, ExternalLink, Save, SaveAll, Download, PanelLeftClose, PanelLeftOpen, Code2, BookOpen, Search, Settings2, Info, Focus, AlignCenter, Undo2, Redo2, Bold, Italic, Strikethrough, Heading1, Heading2, Heading3, Heading4, List, ListOrdered, Quote, ImagePlus, Table2, Sigma, Workflow, Link, Highlighter, Bookmark, X, ChevronUp, ChevronDown, Eraser, Columns2, Rows3, Trash2, FileText, MoreHorizontal, Printer, Check, ZoomIn, ZoomOut, ArrowUpRight, History, Maximize, ArrowUpToLine, CornerUpLeft, Volume2, Pause, Play, Square, SkipBack, SkipForward, Plus, Copy, Minus, Scissors };
const icon = name => `<i data-lucide="${name}" aria-hidden="true"></i>`;
const button = (name, label, action, extra = '') => `<button type="button" class="icon-button" title="${label}" aria-label="${label}" data-action="${action}" ${extra}>${icon(name)}</button>`;
const swatchNames = { yellow: '淡黄', green: '浅绿', blue: '天蓝', pink: '浅粉', orange: '淡橙' };
const backgroundOptions = side => Object.entries(themes).map(([name, theme]) => `<button type="button" class="theme-option" data-theme-side="${side}" data-theme="${name}" aria-pressed="false"><span data-paper="${theme.paper}" style="background-color:${theme.value}"></span>${theme.name}</button>`).join('');
const familyOptions = families => Object.entries(families).map(([key, name]) => `<option value="${key}">${name}</option>`).join('');
const readingFonts = {
  book: "'Literata', 'Noto Serif SC', 'Source Han Serif SC', 'STZhongsong', 'Songti SC', 'SimSun', serif",
  sans: "'Manrope', 'Noto Sans SC', 'Microsoft YaHei', sans-serif",
  kai: "'LXGW WenKai', 'KaiTi', 'STKaiti', 'Noto Serif SC', 'SimSun', serif",
  fangsong: "'FangSong', 'STFangsong', 'Noto Serif SC', 'SimSun', serif",
  display: "'STZhongsong', 'Source Han Serif SC', 'Noto Serif SC', 'Songti SC', 'SimSun', serif",
  rounded: "'HarmonyOS Sans SC', 'MiSans', 'Manrope', 'Microsoft YaHei UI', 'Microsoft YaHei', sans-serif",
  mono: "'Cascadia Code', Consolas, 'Courier New', 'Microsoft YaHei', monospace",
  jetbrains: "'JetBrains Mono', 'Fira Code', 'Cascadia Code', Consolas, 'Microsoft YaHei', monospace",
  consolas: "Consolas, 'Liberation Mono', 'Courier New', 'Microsoft YaHei', monospace",
  sansMono: "'Cascadia Mono', Consolas, 'Microsoft YaHei UI', 'Noto Sans SC', monospace",
};
const fontCategoryLabels = {
  book: '书卷宋体',
  sans: '清晰黑体',
  kai: '楷书风格',
  fangsong: '古典仿宋',
  display: '人文标宋',
  rounded: '现代圆黑',
  mono: 'Cascadia 等宽',
  jetbrains: 'JetBrains 编程体',
  consolas: 'Consolas 经典等宽',
  sansMono: '雅黑混排等宽',
  inherit: '跟随正文字体',
};
const fontPresets = {
  classic: { label: '经典书刊', readingFont: 'book', headingFont: 'inherit', tableFont: 'sans', quoteFont: 'sans', codeFont: 'mono' },
  modern: { label: '现代清晰', readingFont: 'sans', headingFont: 'sans', tableFont: 'sans', quoteFont: 'sans', codeFont: 'jetbrains' },
  editorial: { label: '人文古籍', readingFont: 'book', headingFont: 'display', tableFont: 'book', quoteFont: 'kai', codeFont: 'consolas' },
  manuscript: { label: '温润手稿', readingFont: 'kai', headingFont: 'display', tableFont: 'sans', quoteFont: 'fangsong', codeFont: 'sansMono' },
};
const releaseNotes = [
  ['0.11.65', '百万字多表文档毫秒级解析与分表虚拟滚动加速', '2026-12-28'],
  ['0.11.64', '支持安全内联HTML样式标签与富文本代码块对标渲染', '2026-12-23'],
  ['0.11.63', '表格点击与选区更新保持智能列宽不跳变均分', '2026-12-16'],
  ['0.11.62', '零伴生文件批注中心库与原生AI命令行及MCP协议服务', '2026-12-13'],
  ['0.11.61', '商业级深蓝与玄墨双色品牌标志及深浅主题自适应图标', '2026-12-12'],
  ['0.11.60', '多文档工作区跨文件高亮与批注汇总中心及一键笔记导出', '2026-12-12'],
  ['0.11.59', '独立网页书内置交互批注阅读器与按色导航及浮窗批注预览', '2026-12-12'],
  ['0.11.58', '局部快照对比仅看差异行切换与历史高亮回溯预览', '2026-12-12'],
  ['0.11.57', '页内书签自定义重命名、所属章节徽章与滚动条标记导轨', '2026-12-12'],
  ['0.11.56', '表格行内荧光高亮、单元格批注与排序移位零漂移重映射', '2026-12-12'],
  ['0.11.55', '批注与高亮全文检索过滤及上/下一处顺序导航流', '2026-12-12'],
  ['0.11.54', '导出附带高亮批注汇总索引表与双栏高亮悬停双向同步', '2026-12-11'],
  ['0.11.53', '跨列表引用多块选区平滑高亮、相邻同色无损合并与微调', '2026-12-11'],
  ['0.11.52', '阅读高亮绑定审阅批注、悬停气泡预览与按色筛选批量换色', '2026-12-11'],
  ['0.11.51', '可视区空段偏移高亮实时渲染、同色开关与清除同步', '2026-12-11'],
  ['0.11.50', '表格紧凑工具条、更多二级面板、粘性避障与最近动作', '2026-12-11'],
  ['0.11.49', '高亮缓存治理、结构域查找替换、章节专注锁定与导出预检', '2026-12-10'],
  ['0.11.48', '块级增量重映射、脚注顺序重排、复制章节与图片HTML', '2026-12-10'],
  ['0.11.47', '代码块装饰缓存、表格列自动编号、待办复制与标题编辑', '2026-12-10'],
  ['0.11.46', '表格结构缓存、按列一键去重、提示块标题与折叠块复制', '2026-12-10'],
  ['0.11.45', '提示块按块缓存、表格列大小写、代码点选高亮与待办筛选', '2026-12-10'],
  ['0.11.44', '待办按块缓存、代码块独立行号、表格前后缀与目录折展', '2026-12-10'],
  ['0.11.43', '行内语义按块缓存、待办全选重置、表格代码列与棋盘背景', '2026-12-10'],
  ['0.11.42', '章节字数增量缓存、独窗切图旋转、冻结首列与今日截止', '2026-12-10'],
  ['0.11.41', '按块缓存字数、光标插图剪切独窗、表格中位极差任务移位', '2026-12-10'],
  ['0.11.40', '表格合帧复用、列查重补空位、代码美化与章节升降级', '2026-12-10'],
  ['0.11.39', '滚动几何缓存、表格转置统一对齐与选词贴链及引用解绑', '2026-12-10'],
  ['0.11.38', '源码双栏增量同步缓存、表格千分位互换与链接浮窗编辑', '2026-12-09'],
  ['0.11.37', '单趟替换缓存大纲、清行去空行、待办进度与代码导出', '2026-12-09'],
  ['0.11.36', '视口分窗搜索、双栏大纲折展、表格拷复行与折行快拷', '2026-12-09'],
  ['0.11.35', '导出分片防卡、长表吸顶拷列、Diff净拷与公式引用', '2026-12-09'],
  ['0.11.34', '代码行号缓存、表格列移位填表、终端净拷与交互脚注', '2026-12-09'],
  ['0.11.33', '增量解析提速、带行号复制、表格移位与页内书签', '2026-12-09'],
  ['0.11.32', '大表采样缓存、代码行高亮吸顶、图片重绑与跳转回退', '2026-12-09'],
  ['0.11.31', '大文档空闲统计、提示块切换、表格汇总与原图复制', '2026-12-08'],
  ['0.11.30', '视口优先图表缓存、页内锚点预览、终端日志与高亮摘录', '2026-12-08'],
  ['0.11.29', '源码懒加载瘦身、表格调宽快排、公式源码复制与章节折叠', '2026-12-08'],
  ['0.11.28', '首屏瘦身与行级同步、冻结首列及高亮导出画廊', '2026-12-08'],
  ['0.11.27', '零闪烁原生主题同步、折叠YAML属性与代码块行号', '2026-12-08'],
  ['0.11.26', '本地时光机、中英排版美化、表格排序统计与独立网页书', '2026-12-07'],
  ['0.11.25', '智能粘贴目录树、表格胶囊、命令面板与版式导出', '2026-12-05'],
  ['0.11.24', '选中快插斜杠菜单、高亮块与图片工具栏、多标签栏', '2026-12-02'],
  ['0.11.23', '默认进入阅读视图，预注入配置消除启动双栏闪现', '2026-12-02'],
  ['0.11.22', '升级滑块式三段视图切换并收起设置面板分类', '2026-12-01'],
  ['0.11.21', '优化冷启动与热打开速度并清理空草稿目录', '2026-12-01'],
  ['0.11.20', '优化软件说明双行更新布局，支持启动自动弹窗升级', '2026-12-01'],
  ['0.11.19', '软件说明新增在线更新，支持启动自动弹窗一键升级', '2026-12-01'],
  ['0.11.18', '升级三段视图胶囊、目录筛选折叠、悬浮查找与排版阶梯', '2026-11-29'],
  ['0.11.17', '设置升级折叠面板，新增五类内容独立字体与四套预设', '2026-11-20'],
  ['0.11.16', '阅读宽度扩至1920px并支持自适应铺满窗口', '2026-11-19'],
  ['0.11.15', '阅读设置新增目录换行开关，跨章表格预加载防提前释放', '2026-11-19'],
  ['0.11.14', '拖动目录分隔线或缩放分栏宽度时锁定当前章节定位', '2026-11-19'],
  ['0.11.13', '修复大文档表格偶发停留占位，加固即时渲染与挂载', '2026-11-12'],
  ['0.11.12', '点击放置光标与划词复制时锁定视口，不再跳中连滚', '2026-11-10'],
  ['0.11.11', '搜索定位后修改正文保持匹配序号，继续顺延跳转', '2026-11-10'],
  ['0.11.10', '修复多行Setext标题后搜索失准，醒目标记当前命中', '2026-11-09'],
  ['0.11.9', '优化朗读防拆词韵律，扩充16款音色与选段试听', '2026-11-07'],
  ['0.11.8', '新增专业书籍神经网络朗读，收窄设置背景色块', '2026-11-07'],
  ['0.11.7', '阅读高亮栏仅在划词选中文字时出现，纯光标不弹出', '2026-10-31'],
  ['0.11.6', '修复Ctrl+F偶发无障碍行内布局崩溃', '2026-10-27'],
  ['0.11.5', '支持HTML封面显示，隐藏注释并保留锚点', '2026-10-22'],
  ['0.11.4', '隔离搜索刷新，图表八成显示与单双击分工', '2026-10-21'],
  ['0.11.3', '保留序号换行，图片占位与缺图保存可确认', '2026-10-19'],
  ['0.11.2', '修复大文档表格加载与宽表横向滚动回弹', '2026-10-17'],
  ['0.11.1', '章节引用支持跳转，技能头部显示属性表', '2026-10-17'],
  ['0.11.0', '按文件记忆阅读位置，新增文首与恢复箭头', '2026-10-16'],
  ['0.10.1', '隔离浏览器快捷键，降低首次搜索冲突风险', '2026-10-15'],
  ['0.10.0', '图片自动读取，新增MD内嵌保存与影响提示', '2026-10-14'],
  ['0.9.1', '修复父目录图片读取，优化保存下拉字号', '2026-10-14'],
  ['0.9.0', '导航面板支持拖宽，目录随阅读章节同步', '2026-10-14'],
  ['0.8.0', '新增独立窗口开关，支持拖出文件安全拆分', '2026-10-13'],
  ['0.7.0', '新增多文档工作空间，独立恢复与有界缓存', '2026-10-12'],
  ['0.6.2', '品牌名称下新增轻快标语，两种发行同步更新', '2026-10-12'],
  ['0.6.1', '分离文档图标，修复版本关联并增加日期列', '2026-10-11'],
  ['0.6.0', '新增分层暗色主题，外部修改自动同步保护', '2026-10-11'],
  ['0.5.1', '修复图片导出，优化列宽与版本记录展示', '2026-10-11'],
  ['0.5.0', '导出排版随设置，新增五色主题及滚轮缩放', '2026-10-10'],
  ['0.4.4', '修复单栏搜索定位，新增按标题分组结果', '2026-10-10'],
  ['0.4.3', '修复备注和嵌套引用内表格长期停留占位', '2026-10-09'],
  ['0.4.2', '改善备注底色、目录定位及大图缩放阅读', '2026-10-09'],
  ['0.4.1', '采用透明标识，支持正文目录与分页导出', '2026-10-09'],
  ['0.4.0', '支持合并表格与按需加载，升级玻璃界面', '2026-10-09'],
  ['0.3.5', '新增另存为入口，按实际文字准确统计字数', '2026-10-09'],
  ['0.3.4', '默认恢复上次关闭文档，首次启动保持空白', '2026-10-09'],
  ['0.3.3', '新增打开历史与故障日志，加固搜索和恢复', '2026-10-09'],
  ['0.3.2', '修复源码与阅读区联动，改善长文滚动定位', null],
  ['0.3.1', '压缩静态资源并按需加载，降低启动负担', '2026-10-07'],
  ['0.3.0', '新增快捷键、高亮配色及完整文档导出功能', '2026-10-06'],
  ['0.2.0', '增加两栏独立背景，改善中文字体阅读排版', null],
];
let startupError;
const helloPromise = call('hello').catch(error => { startupError = error; return {}; });
const bootSettings = (() => {
  if (typeof window !== 'undefined' && window.__INKLET_BOOT_SETTINGS__ && typeof window.__INKLET_BOOT_SETTINGS__ === 'object') {
    return window.__INKLET_BOOT_SETTINGS__;
  }
  try {
    const cached = localStorage.getItem('inklet:boot-settings');
    if (cached) return JSON.parse(cached);
  } catch {}
  return null;
})();
const defaultSourceEnabled = !desktop && typeof window !== 'undefined' ? (Boolean(navigator.webdriver) && window.innerWidth >= 760) : false;
const bootSource = bootSettings?.source !== undefined ? Boolean(bootSettings.source) : defaultSourceEnabled;
const bootRich = bootSettings?.rich !== undefined ? Boolean(bootSettings.rich) : true;
const bootViewMode = bootSource && bootRich ? 'split' : bootSource ? 'source' : bootRich ? 'rich' : 'empty';
const bootSidebar = bootSettings?.sidebar !== undefined ? Boolean(bootSettings.sidebar) : true;
const bootOutlineSide = bootSettings?.outlineSide === 'right' ? 'right' : 'left';
const bootToolbarCompact = Boolean(bootSettings?.toolbarCompact);
const bootLeftPaper = themes[bootSettings?.leftTheme] || themes.white;
const bootRightPaper = themes[bootSettings?.rightTheme] || themes.white;
const bootPaperTexture = bootSettings?.paperTexture !== false;
const bootPaneStyle = theme => `--pane-bg:${theme.value};--pane-ink:${theme.ink || '#303831'};--pane-muted:${theme.muted || '#77847b'};--pane-accent:${theme.accent || '#286d5a'}`;
if (!bootSidebar) document.body.classList.add('hide-sidebar');

document.querySelector('#app').innerHTML = `
  <header class="app-header">
    <div id="reading-progress-bar" class="reading-progress-bar" aria-hidden="true"></div>
    <div class="brand"><img class="brand-logo" src="/inklet.png?v=transparent-20261009" width="44" height="44" alt="Inklet 墨点标志"><span class="brand-copy"><span class="brand-name">Inklet <small>墨点</small></span><span class="brand-tagline">轻快落笔，顺手成文。</span></span></div>
    <div class="file-heading"><span id="file-name"></span><span id="dirty-dot" hidden></span><div class="workspace-tab-bar" id="workspace-tab-bar" role="tablist" aria-label="多文档标签栏"></div></div>
    <div class="header-actions">
      ${button('file-plus-2', '新建', 'new')}${button('folder-open', '打开文件', 'open')}${button('save', '保存', 'save')}${button('save-all', '另存为', 'save-as')}
      ${button('download', '导出文档', 'print')}
      <span class="tool-separator"></span>${button('search', '查找与替换', 'search')}${button('highlighter', '阅读高亮标记索引', 'toggle-highlight-index', 'id="highlight-index-trigger" aria-expanded="false" aria-controls="highlight-index-popover"')}${button('terminal', '命令面板 (Ctrl+Shift+P)', 'command-palette', 'aria-haspopup="dialog" aria-controls="command-palette-dialog"')}${button('settings-2', '阅读设置', 'settings')}
      <button type="button" class="update-pill-button" id="update-pill-button" data-action="open-update-modal" hidden title="发现新版本，点击打开一键在线更新"><span class="update-pill-dot" aria-hidden="true"></span><span id="update-pill-text">发现新版</span></button>
      ${button('info', '软件说明', 'about', 'aria-haspopup="dialog" aria-controls="about-dialog"')}
    </div>
  </header>
  <div class="app-body" data-outline-side="${bootOutlineSide}">
    <aside class="sidebar" id="document-sidebar" aria-label="文档导航">
      <div class="sidebar-heading workspace-tabs"><div class="nav-tabs" role="tablist" aria-label="文档导航视图"><button type="button" role="tab" data-tab="workspace">工作空间 <span id="workspace-count">0</span></button><button type="button" role="tab" data-tab="outline">目录</button><button type="button" role="tab" data-tab="marks">标记 <span id="mark-count">0</span></button></div>${button('panel-left-close', '收起文档导航', 'sidebar')}</div>
      <div id="workspace-panel"><div class="workspace-commands">${button('folder-open', '打开多个文件', 'open')}${button('folder-plus', '打开文件夹目录', 'open-folder', 'id="open-folder-button"')}${button('save-all', '保存全部文件', 'save-workspace')}${button('highlighter', '工作区跨文档高亮与批注汇总中心', 'open-workspace-marks', 'id="open-workspace-marks-button"')}${button('arrow-up-right', '在独立窗口中打开当前文件', 'detach-file', 'id="detach-file-button"')}${button('x', '关闭全部文件', 'close-workspace')}</div><div class="workspace-search-bar"><div class="workspace-search-row">${icon('search')}<input type="search" id="workspace-search-input" class="workspace-search-input" placeholder="跨文档全文检索..." aria-label="跨文档全文检索" autocomplete="off"><button type="button" id="workspace-case-toggle" class="text-toggle workspace-mini-toggle" title="区分大小写" aria-label="跨文档区分大小写" aria-pressed="false">Aa</button><button type="button" id="workspace-regex-toggle" class="text-toggle workspace-mini-toggle" title="正则表达式" aria-label="跨文档正则表达式" aria-pressed="false">.*</button></div><div id="workspace-search-status" class="workspace-search-status" role="status" hidden></div></div><div id="workspace-search-results" class="workspace-search-results" role="list" aria-label="跨文档搜索结果" hidden></div><section id="mounted-folder-section" class="mounted-folder-section" aria-label="文件夹目录树" hidden><div class="mounted-folder-bar"><button type="button" class="mounted-folder-title-btn" id="mounted-folder-toggle" aria-expanded="true" title="展开/收起文件夹目录"><span class="mounted-folder-caret">${icon('chevron-down')}</span><span class="mounted-folder-title-icon">${icon('folder-open')}</span><span id="mounted-folder-name" class="mounted-folder-name"></span></button><div class="mounted-folder-actions">${button('file-plus-2', '在文件夹中新建文档', 'folder-new-file')}${button('folder-plus', '新建子文件夹', 'folder-new-dir')}${button('refresh-cw', '刷新目录树', 'folder-refresh')}${button('x', '关闭文件夹', 'close-folder')}</div></div><div id="mounted-folder-tree" class="mounted-folder-tree" role="tree" aria-label="文件夹文件列表"></div></section><div id="workspace-files" role="list" aria-label="已打开文件"></div></div>
      <button class="current-file" id="active-file-label" data-action="document" hidden><span>${icon('file-text')}</span><span id="sidebar-file"></span></button>
      <div class="outline-filter-bar" id="outline-filter-bar" hidden><input type="search" id="outline-filter-input" class="outline-filter-input" placeholder="筛选章节..." aria-label="筛选章节" autocomplete="off"><div class="outline-depth-group" role="group" aria-label="目录展开层级"><button type="button" class="outline-depth-btn active" data-outline-depth="0" title="展开全部章节层级" aria-pressed="true">全展</button><button type="button" class="outline-depth-btn" data-outline-depth="1" title="仅展开一级标题 (H1)" aria-pressed="false">H1</button><button type="button" class="outline-depth-btn" data-outline-depth="2" title="展开至二级标题 (H2)" aria-pressed="false">H2</button><button type="button" class="outline-depth-btn outline-fold-all-toggle" id="outline-fold-all-toggle" data-action="outline-toggle-fold-all" title="一键折叠全部目录子章节（不滚动正文）" aria-label="折叠全部目录层级" aria-pressed="false">折叠全部</button></div><button type="button" class="icon-button outline-fold-btn" data-action="fold-all-headings" title="收起全部章节内容" aria-label="收起全部章节内容">${icon('chevron-up')}</button><button type="button" class="icon-button outline-fold-btn" data-action="unfold-all-headings" title="展开全部已收起章节" aria-label="展开全部已收起章节">${icon('chevron-down')}</button><button type="button" class="icon-button outline-mindmap-btn" data-action="open-mindmap" title="章节结构思维导图" aria-label="章节结构思维导图">${icon('workflow')}</button></div>
      <nav id="outline" aria-label="文档目录" hidden></nav><div id="marks-list" hidden></div>
      <div class="sidebar-footer"><span class="local-indicator"></span><span>本地文档</span><small>${releaseNotes[0][0]}</small></div>
      <div class="sidebar-resizer" id="sidebar-resizer" role="separator" aria-label="调整文档导航宽度" aria-controls="document-sidebar" aria-orientation="vertical" tabindex="0" title="拖动调整导航宽度，双击恢复默认"></div>
    </aside>
    <main class="main-area">
      <div class="toolbar${bootToolbarCompact ? ' toolbar-compact' : ''}" role="toolbar" aria-label="编辑工具">
        <div class="toolbar-tools">
          ${button('panel-left-open', '显示或关闭目录', 'sidebar')}${button('undo-2', '撤销', 'undo')}${button('redo-2', '重做', 'redo')}
          <div class="toolbar-format-group" id="toolbar-format-group">
            <span class="tool-separator"></span><div class="toolbar-dropdown-group" id="heading-dropdown-group">${button('heading-2', '标题', 'heading')}<button type="button" class="icon-button combo-arrow-button" title="选择标题层级" aria-label="选择标题层级" data-action="heading-menu-toggle" aria-haspopup="menu" aria-expanded="false">${icon('chevron-down')}</button><div class="toolbar-menu" id="heading-menu" role="menu" aria-label="标题层级" hidden><button type="button" class="toolbar-menu-item" role="menuitem" data-action="heading-1"><strong>H1</strong><span>一级标题</span></button><button type="button" class="toolbar-menu-item" role="menuitem" data-action="heading-2"><strong>H2</strong><span>二级标题</span></button><button type="button" class="toolbar-menu-item" role="menuitem" data-action="heading-3"><strong>H3</strong><span>三级标题</span></button><button type="button" class="toolbar-menu-item" role="menuitem" data-action="heading-4"><strong>H4</strong><span>四级标题</span></button><button type="button" class="toolbar-menu-item" role="menuitem" data-action="paragraph"><strong>P</strong><span>普通段落</span></button><div class="toolbar-menu-divider"></div><button type="button" class="toolbar-menu-item" role="menuitem" data-action="heading-promote-section"><strong>↑H</strong><span>章节整体升级</span></button><button type="button" class="toolbar-menu-item" role="menuitem" data-action="heading-demote-section"><strong>↓H</strong><span>章节整体降级</span></button></div></div>${button('bold', '加粗', 'bold')}${button('italic', '斜体', 'italic')}${button('strikethrough', '删除线', 'strike')}
            <span class="tool-separator"></span>${button('list', '无序列表', 'bullet')}${button('list-ordered', '有序列表', 'ordered')}${button('quote', '引用', 'quote')}${button('link', '插入链接', 'link')}
            <span class="tool-separator"></span>${button('image-plus', '插入图片', 'image')}${button('table-2', '插入表格', 'table')}<div class="toolbar-dropdown-group" id="insert-dropdown-group"><button type="button" class="icon-button toolbar-insert-trigger" title="插入代码块、公式、图表、任务列表或提示块" aria-label="插入扩展块" data-action="insert-menu-toggle" aria-haspopup="menu" aria-expanded="false">${icon('plus')}<span class="insert-trigger-label">插入</span>${icon('chevron-down')}</button><div class="toolbar-menu" id="insert-menu" role="menu" aria-label="插入扩展内容" hidden><button type="button" class="toolbar-menu-item" role="menuitem" title="任务列表" aria-label="任务列表" data-action="task-list">${icon('check')}<span>任务列表</span></button><button type="button" class="toolbar-menu-item" role="menuitem" title="提示高亮块" aria-label="提示高亮块" data-action="callout-note">${icon('info')}<span>提示块 (Callout)</span></button><button type="button" class="toolbar-menu-item" role="menuitem" title="代码块" aria-label="代码块" data-action="code-block">${icon('code-2')}<span>代码块</span></button><button type="button" class="toolbar-menu-item" role="menuitem" title="数学公式" aria-label="数学公式" data-action="math">${icon('sigma')}<span>数学公式</span></button><button type="button" class="toolbar-menu-item" role="menuitem" title="Mermaid 图表" aria-label="Mermaid 图表" data-action="diagram">${icon('workflow')}<span>Mermaid 图表</span></button></div></div>
          </div>
          <button type="button" class="toolbar-compact-pill${bootToolbarCompact ? ' active' : ''}" data-action="toggle-toolbar-compact" title="收起或展开排版工具图标" aria-label="切换精简工具栏" aria-pressed="${bootToolbarCompact}">${icon('more-horizontal')}<span id="toolbar-compact-label">${bootToolbarCompact ? '展开排版栏' : '精简'}</span></button>
        </div>
        <div class="view-tools">${button('volume-2', '书籍朗读', 'read-aloud', 'aria-pressed="false"')}<span class="tool-separator"></span>${button('focus', '专注模式', 'focus')}${button('align-center', '打字机模式', 'typewriter')}<span class="tool-separator"></span><div class="view-segment-group" role="group" aria-label="视图模式切换" data-view-mode="${bootViewMode}"><span class="view-segment-thumb" aria-hidden="true"></span><button type="button" class="icon-button segment-button${bootViewMode === 'source' ? ' active' : ''}" title="源码视图" aria-label="源码视图" data-action="source" aria-pressed="${bootViewMode === 'source'}">${icon('code-2')}<span class="segment-label">源码</span></button><button type="button" class="icon-button segment-button${bootViewMode === 'split' ? ' active' : ''}" title="双栏视图" aria-label="双栏视图" data-action="view-split" aria-pressed="${bootViewMode === 'split'}">${icon('columns-2')}<span class="segment-label">双栏</span></button><button type="button" class="icon-button segment-button${bootViewMode === 'rich' ? ' active' : ''}" title="阅读编辑视图" aria-label="阅读编辑视图" data-action="rich" aria-pressed="${bootViewMode === 'rich'}">${icon('book-open')}<span class="segment-label">阅读</span></button></div></div>
      </div>
      <section class="speech-panel" id="speech-panel" hidden aria-label="书籍朗读">
        <div class="speech-status-group">${icon('volume-2')}<span id="speech-status" role="status">正在朗读</span><span id="speech-preview"></span></div>
        <div class="speech-controls">
          <select id="speech-bar-voice" class="speech-select" aria-label="朗读音色">${renderSpeechVoiceOptions()}</select>
          <select id="speech-bar-pitch" class="speech-select speech-pitch-select" aria-label="朗读语调">${speechPitches.map(([value, label]) => `<option value="${value}">${label.replace(/（.*）/, '')}</option>`).join('')}</select>
          <select id="speech-bar-rate" class="speech-select speech-rate-select" aria-label="朗读倍速">${[0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2].map(rate => `<option value="${rate}">${rate.toFixed(2).replace(/\.?0+$/, '')}x</option>`).join('')}</select>
          <select id="speech-bar-stop-mode" class="speech-select speech-stop-select" aria-label="朗读停止方式">${speechStopModes.map(([value, label]) => `<option value="${value}">${label}</option>`).join('')}</select>
          ${button('skip-back', '上一段', 'speech-prev')}${button('pause', '暂停朗读', 'speech-toggle', 'id="speech-toggle-button"')}${button('skip-forward', '下一段', 'speech-next')}${button('square', '停止朗读', 'speech-stop')}
        </div>
      </section>
      <section class="search-panel" id="search-panel" hidden aria-label="查找与替换">
        <div class="search-line"><button type="button" class="icon-button search-replace-toggle" data-action="toggle-replace" title="展开或收起替换" aria-label="展开或收起替换" aria-expanded="true">${icon('chevron-down')}</button>${icon('search')}<input id="search-input" aria-label="查找内容" placeholder="查找" autocomplete="off"><button id="case-toggle" class="text-toggle" title="区分大小写" aria-label="区分大小写" aria-pressed="false">Aa</button><button id="whole-toggle" class="text-toggle" title="全字匹配" aria-label="全字匹配" aria-pressed="false">ab</button><button id="regex-toggle" class="text-toggle" title="使用正则表达式 (支持 $1 捕获组替换)" aria-label="正则表达式" aria-pressed="false">.*</button><button type="button" id="search-scope-toggle" class="text-toggle search-scope-toggle" data-action="search-scope-cycle" data-search-scope="all" title="限定查找与替换结构范围（点击切换：全文 / 仅代码块 / 仅表格 / 仅标题）" aria-label="查找结构范围">全文</button><span id="search-count">0 处</span>${button('chevron-up', '上一个匹配', 'previous')}${button('chevron-down', '下一个匹配', 'next')}${button('x', '关闭查找', 'search-close')}</div>
        <div class="search-line search-replace-line" id="search-replace-line"><input id="replace-input" aria-label="替换内容" placeholder="替换为"><button class="small-command" data-action="replace">替换</button><button class="small-command" data-action="replace-all">全部替换</button><small id="search-time"></small></div>
      </section>
      <div id="external-change" class="external-change" role="status" hidden><span id="external-change-message"></span><div><button type="button" class="small-command" data-action="external-view">查看磁盘版本</button><button type="button" class="small-command" data-action="external-save-as">另存当前版本</button></div></div>
      <div id="image-access" class="external-change" role="status" hidden><span>部分图片无法读取，请确认文件路径及格式。</span><div><button type="button" class="small-command" data-action="retry-images">重新加载</button>${button('x', '关闭图片提示', 'dismiss-images')}</div></div>
      <div class="editor-layout">
      <div class="editor-workspace${bootSource && bootRich ? '' : ' one-pane'}" id="workspace">
        <section class="editor-pane source-pane" aria-label="源码面板" data-paper-mode="${bootLeftPaper.family === 'dark' ? 'dark' : 'light'}" data-paper="${Boolean(bootLeftPaper.paper && bootPaperTexture)}" style="${bootPaneStyle(bootLeftPaper)}" ${bootSource ? '' : 'hidden'}><div class="pane-heading"><span>MARKDOWN</span><div><span id="line-info">Ln 1, Col 1</span>${button('x', '关闭源码视图', 'close-source')}</div></div><div id="source-editor"></div></section>
        <div class="splitter" id="splitter" role="separator" aria-label="调整双栏宽度" aria-orientation="vertical" tabindex="0" ${bootSource && bootRich ? '' : 'hidden'}></div>
        <section class="editor-pane rich-pane" aria-label="阅读面板" data-paper-mode="${bootRightPaper.family === 'dark' ? 'dark' : 'light'}" data-paper="${Boolean(bootRightPaper.paper && bootPaperTexture)}" style="${bootPaneStyle(bootRightPaper)}" ${bootRich ? '' : 'hidden'}>
          <div class="pane-heading"><span>阅读与编辑</span><div>${button('focus', '章节专注锁定（仅高亮当前小节，其余半透明弱化）', 'section-focus-lock', 'id="pane-section-focus-button" aria-pressed="false"')}${button('volume-2', '朗读本文档', 'read-aloud', 'id="pane-read-aloud-button" aria-pressed="false"')}${button('bookmark', '在当前位置添加或移除页内书签 (Ctrl+Alt+B)', 'toggle-bookmark', 'id="pane-bookmark-button"')}<span class="jump-nav-group" role="group" aria-label="文档内跳转历史">${button('chevron-left', '后退到跳转前位置 (Alt+←)', 'jump-back', 'id="jump-back-button" disabled')}${button('chevron-right', '前进到跳转后位置 (Alt+→)', 'jump-forward', 'id="jump-forward-button" disabled')}</span>${button('arrow-up-to-line', '回到文首', 'reading-start')}${button('corner-up-left', '回到上次阅读位置', 'reading-return', 'id="reading-return-button" disabled')}</div></div>
          <div id="rich-editor"></div>
          <div id="scrollbar-marker-rail" class="scrollbar-marker-rail" aria-label="全文高亮与书签位置轨" hidden></div>
          <div id="empty-doc-watermark" class="empty-doc-watermark" aria-hidden="true" hidden>
            <div class="empty-doc-watermark-inner">
              <p class="empty-doc-watermark-title">轻快落笔，或从本地打开 Markdown 文档</p>
              <div class="empty-doc-watermark-hints">
                <span><kbd>/</kbd> 斜杠快插块</span>
                <span><kbd>Ctrl+O</kbd> 打开文件</span>
                <span><kbd>Ctrl+Shift+P</kbd> 命令面板</span>
              </div>
            </div>
          </div>
        </section>
        <div class="empty-workspace" id="empty-workspace" ${bootSource || bootRich ? 'hidden' : ''}>${icon('book-open')}<span>视图已关闭</span></div>
      </div>
      <aside id="search-results-panel" class="search-results-panel" aria-label="搜索结果" hidden><div class="search-results-heading"><h2>搜索结果</h2>${button('x', '关闭搜索结果', 'search-results-close')}</div><div id="search-results-summary" class="search-results-summary" role="status"></div><div id="search-results-list" class="search-results-list"></div></aside>
      </div>
      <footer class="status-bar copyright-notice"><div class="status-left"><button type="button" class="history-trigger" data-action="open-history" aria-haspopup="dialog" aria-controls="history-dialog" title="历史记录">${icon('history')}<span>历史记录</span></button><span id="save-state"></span></div><div class="status-right"><button type="button" id="word-count" class="word-count-trigger" data-action="toggle-word-stats" aria-expanded="false" aria-controls="word-stats-popover"></button><span id="selection-count"></span><span class="status-encoding">UTF-8</span><button data-action="zoom-out" aria-label="缩小字体">${icon('zoom-out')}</button><button type="button" id="font-size" class="font-size-reset" data-action="zoom-reset" title="点击重置默认字号 (18px)" aria-label="重置默认字号">18</button><button data-action="zoom-in" aria-label="放大字体">${icon('zoom-in')}</button></div></footer>
    </main>
  </div>
  <dialog id="history-dialog" class="history-dialog" aria-labelledby="history-title"><form method="dialog"><div class="dialog-heading"><h2 id="history-title">历史与版本</h2><div class="history-mode-tabs" role="tablist" aria-label="历史模式"><button type="button" class="history-mode-tab active" role="tab" data-history-tab="recent" aria-selected="true">最近打开文档</button><button type="button" class="history-mode-tab" role="tab" data-history-tab="snapshots" aria-selected="false">当前文档时光机</button></div><button class="icon-button" aria-label="关闭历史记录">${icon('x')}</button></div><div id="history-list" class="history-list"></div><div id="snapshot-panel" class="snapshot-panel" hidden><div class="snapshot-toolbar"><span id="snapshot-doc-label" class="snapshot-doc-label"></span><button type="button" class="small-command" data-action="snapshot-record">${icon('plus')} 立即存点</button></div><div class="snapshot-split"><div id="snapshot-list" class="snapshot-list" role="listbox" aria-label="历史快照列表"></div><div class="snapshot-preview-pane"><div class="snapshot-preview-head"><div class="snapshot-preview-head-left"><span id="snapshot-diff-stats" class="snapshot-diff-stats"></span><span id="snapshot-highlights-badge" class="snapshot-highlights-badge" hidden></span></div><div class="snapshot-preview-head-actions"><button type="button" class="small-command" id="snapshot-view-mode-btn" data-action="snapshot-toggle-view" aria-pressed="false" hidden>只看变动行</button><button type="button" class="primary-command small-primary" id="snapshot-restore-btn" data-action="snapshot-restore" hidden>恢复此版本</button></div></div><div id="snapshot-highlights-preview" class="snapshot-highlights-preview" hidden></div><div id="snapshot-diff-view" class="snapshot-diff-view"></div></div></div></div><div class="dialog-footer"><span id="history-count" role="status"></span><button class="primary-command">关闭</button></div></form></dialog>
  <dialog id="history-error-dialog" class="history-error-dialog" aria-labelledby="history-error-title"><form method="dialog"><div class="dialog-heading"><h2 id="history-error-title">无法打开文件</h2><button class="icon-button" aria-label="关闭文件提示">${icon('x')}</button></div><div class="history-error-content"><p id="history-error-message"></p><p id="history-error-path"></p></div><div class="dialog-footer"><button class="primary-command">确定</button></div></form></dialog>
  <div class="selection-tools" id="selection-tools" role="toolbar" aria-label="阅读高亮" hidden>
    <div class="selection-tools-main">
      <div class="selection-format-group" role="group" aria-label="文本格式"><button type="button" class="icon-button selection-format-button" data-selection-action="bold" title="加粗选中文字" aria-label="加粗选中文字" aria-pressed="false">${icon('bold')}<span>加粗</span></button><button type="button" class="icon-button selection-format-button" data-selection-action="italic" title="斜体选中文字" aria-label="斜体选中文字" aria-pressed="false">${icon('italic')}<span>斜体</span></button><button type="button" class="icon-button selection-format-button" data-selection-action="strike" title="删除线选中文字" aria-label="删除线选中文字" aria-pressed="false">${icon('strikethrough')}<span>删除线</span></button><button type="button" class="icon-button selection-format-button" data-selection-action="code" title="行内代码" aria-label="行内代码" aria-pressed="false">${icon('code-2')}<span>代码</span></button><button type="button" class="icon-button selection-format-button" data-selection-action="link" title="插入超链接" aria-label="插入超链接" aria-pressed="false">${icon('link')}<span>链接</span></button><button type="button" class="icon-button selection-format-button" data-selection-action="copy" title="复制选中文字" aria-label="复制选中文字">${icon('copy')}<span>复制</span></button><button type="button" class="icon-button selection-format-button" data-selection-action="copy-rich" title="复制为富文本（带内联样式，适配公众号/飞书/Word）" aria-label="复制为富文本">${icon('file-text')}<span>富文本</span></button><button type="button" class="icon-button selection-format-button" data-selection-action="share-card" title="生成精选长图分享卡片" aria-label="生成长图卡片">${icon('image-plus')}<span>卡片</span></button></div>
      <span class="tool-separator"></span>
      <div class="selection-color-group" role="group" aria-label="高亮颜色">${icon('highlighter')}${Object.entries(highlightColors).map(([name, color]) => `<button type="button" class="color-swatch" style="--swatch:${color}" data-color="${name}" title="${swatchNames[name]}高亮" aria-label="${swatchNames[name]}高亮" aria-pressed="false"></button>`).join('')}<button type="button" class="icon-button selection-format-button highlight-note-trigger" id="selection-note-trigger" data-selection-action="highlight-note" title="为当前高亮添加或编辑审阅批注" aria-label="添加或编辑高亮批注" aria-pressed="false">${icon('pencil')}<span>批注</span></button><div class="highlight-nudge-group" id="selection-nudge-group" role="group" aria-label="微调高亮边界" hidden><button type="button" class="highlight-nudge-btn" data-highlight-nudge="start:-1" title="高亮起点左扩 1 字" aria-label="高亮起点左扩 1 字">◀起</button><button type="button" class="highlight-nudge-btn" data-highlight-nudge="start:1" title="高亮起点右缩 1 字" aria-label="高亮起点右缩 1 字">起▶</button><button type="button" class="highlight-nudge-btn" data-highlight-nudge="end:-1" title="高亮终点左缩 1 字" aria-label="高亮终点左缩 1 字">◀终</button><button type="button" class="highlight-nudge-btn" data-highlight-nudge="end:1" title="高亮终点右扩 1 字" aria-label="高亮终点右扩 1 字">终▶</button></div>${button('eraser', '清除高亮', 'clear-highlight')}</div>
      <span class="tool-separator"></span>${button('volume-2', '朗读选中文字', 'speak-selection')}
    </div>
    <form class="selection-note-editor" id="selection-note-editor" hidden>
      <input type="text" id="selection-note-input" class="selection-note-input" placeholder="输入高亮审阅批注（Enter 保存，留空清除）…" aria-label="高亮批注内容" autocomplete="off" spellcheck="false">
      <button type="submit" class="link-tool-btn primary" data-selection-note-save title="保存批注 (Enter)">保存</button>
      <button type="button" class="link-tool-btn" data-selection-action="cancel-note" title="收起批注 (Esc)">取消</button>
    </form>
  </div>
  <div class="slash-menu" id="slash-menu" role="listbox" aria-label="斜杠快捷插入菜单" hidden></div>
  <div class="image-tools" id="image-tools" role="toolbar" aria-label="图片排版工具" hidden>
    <div class="image-tool-group" role="group" aria-label="图片宽度">
      <button type="button" class="image-tool-btn" data-image-width-action="25" title="宽度 25%" aria-pressed="false">25%</button>
      <button type="button" class="image-tool-btn" data-image-width-action="50" title="宽度 50%" aria-pressed="false">50%</button>
      <button type="button" class="image-tool-btn" data-image-width-action="75" title="宽度 75%" aria-pressed="false">75%</button>
      <button type="button" class="image-tool-btn" data-image-width-action="80" title="宽度 80%（默认）" aria-pressed="true">80%</button>
      <button type="button" class="image-tool-btn" data-image-width-action="100" title="宽度 100%" aria-pressed="false">100%</button>
    </div>
    <span class="tool-separator"></span>
    <div class="image-tool-group" role="group" aria-label="图片对齐">
      <button type="button" class="image-tool-btn" data-image-align-action="left" title="居左对齐" aria-pressed="false">居左</button>
      <button type="button" class="image-tool-btn" data-image-align-action="center" title="居中对齐" aria-pressed="true">居中</button>
      <button type="button" class="image-tool-btn" data-image-align-action="right" title="居右对齐" aria-pressed="false">居右</button>
    </div>
    <span class="tool-separator"></span>
    <div class="image-tool-group" role="group" aria-label="图片操作">
      <button type="button" class="image-tool-btn image-tool-icon image-rebind-btn" data-image-action="rebind-file" title="图片路径失效或需更换：重新选择本地图片修复路径" aria-label="重新绑定本地图片" hidden>${icon('refresh-cw')}<span>修复路径</span></button>
      <button type="button" class="image-tool-btn image-tool-icon" data-image-action="zoom" title="放大查看图片（双击图片可独立窗口打开）" aria-label="放大查看图片">${icon('zoom-in')}<span>放大</span></button>
      <button type="button" class="image-tool-btn image-tool-icon" data-image-action="open-window" title="在独立窗口中打开图片预览（双击图片也可打开）" aria-label="独立窗口打开图片">${icon('external-link')}<span>独窗</span></button>
      <button type="button" class="image-tool-btn image-tool-icon" data-image-action="svg-source" title="查看只读 SVG / Draw.io 矢量图源码" aria-label="查看矢量图源码" hidden>${icon('code-2')}<span>源码</span></button>
      <button type="button" class="image-tool-btn image-tool-icon" data-image-action="copy-bitmap" title="复制原图位图到剪贴板（可直接粘贴到微信/Word/飞书）" aria-label="复制原图到剪贴板">${icon('image-plus')}<span>原图</span></button>
      <button type="button" class="image-tool-btn image-tool-icon" data-image-action="reveal-file" title="在资源管理器中定位该图片文件" aria-label="在资源管理器中定位图片">${icon('folder-open')}<span>定位</span></button>
      <button type="button" class="image-tool-btn image-tool-icon" data-image-action="copy" title="复制图片 Markdown（按住 Shift 点击复制为 HTML <img> 标签）" aria-label="复制图片 Markdown">${icon('copy')}<span>MD</span></button>
      <button type="button" class="image-tool-btn image-tool-icon" data-image-action="copy-html" title="复制图片为带宽度与对齐属性的 HTML <img> 标签" aria-label="复制图片 HTML 标签">${icon('code-2')}<span>HTML</span></button>
      <button type="button" class="image-tool-btn image-tool-icon danger" data-image-action="cut" title="剪切图片（复制图片 Markdown 并从当前位置移除，Ctrl+X / Ctrl+Z 可撤销）" aria-label="剪切图片">${icon('scissors')}<span>剪切</span></button>
    </div>
  </div>
  <div class="link-tools" id="link-tools" role="toolbar" aria-label="链接操作" hidden>
    <div class="link-tools-bar" id="link-tools-bar">
      <span class="link-tools-url" id="link-tools-url" title=""></span>
      <span class="tool-separator"></span>
      <button type="button" class="link-tool-btn primary" data-link-action="open" title="打开链接目标" aria-label="打开链接目标">${icon('external-link')}<span>打开</span></button>
      <button type="button" class="link-tool-btn" data-link-action="copy" title="复制链接地址" aria-label="复制链接地址">${icon('copy')}<span>复制</span></button>
      <button type="button" class="link-tool-btn" data-link-action="edit" title="行内编辑链接文字与地址" aria-label="编辑链接">${icon('pencil')}<span>编辑</span></button>
      <button type="button" class="link-tool-btn danger" data-link-action="unlink" title="移除超链接并保留纯文本（Ctrl+Z 可撤销）" aria-label="取消链接">${icon('eraser')}<span>解绑</span></button>
    </div>
    <form class="link-tools-editor" id="link-tools-editor" hidden>
      <input type="text" id="link-edit-text" class="link-edit-input" placeholder="显示文字" aria-label="链接显示文字" autocomplete="off" spellcheck="false">
      <input type="text" id="link-edit-href" class="link-edit-input link-edit-href-input" placeholder="https:// 或 #章节锚点" aria-label="链接目标地址" autocomplete="off" spellcheck="false">
      <button type="submit" class="link-tool-btn primary" data-link-edit-submit title="保存修改 (Enter)">保存</button>
      <button type="button" class="link-tool-btn" data-link-action="cancel-edit" title="取消编辑 (Esc)">取消</button>
    </form>
  </div>
  <div class="footnote-popover" id="footnote-popover" role="dialog" aria-label="脚注预览" hidden>
    <div class="footnote-popover-head">
      <span class="footnote-popover-badge" id="footnote-popover-badge">[1]</span>
      <span class="footnote-popover-hint" id="footnote-popover-hint">点击定位至文末脚注</span>
    </div>
    <div class="footnote-popover-title" id="footnote-popover-title" hidden></div>
    <div class="footnote-popover-body" id="footnote-popover-body"></div>
    <div class="footnote-popover-actions" id="footnote-popover-actions" hidden></div>
  </div>
  <dialog id="settings-dialog" class="settings-dialog"><form method="dialog"><div class="dialog-heading"><h2>阅读设置</h2><div class="dialog-heading-actions"><button type="button" class="small-command settings-expand-toggle" data-action="settings-accordion-all" aria-pressed="false">展开全部</button><button class="icon-button" aria-label="关闭设置">${icon('x')}</button></div></div><div class="settings-content">
    <details class="settings-accordion" data-accordion="appearance">
      <summary class="settings-accordion-summary"><span class="settings-accordion-title">外观与背景</span><span class="settings-accordion-meta" data-accordion-meta="appearance"></span>${icon('chevron-down')}</summary>
      <div class="settings-accordion-body">
        <fieldset><legend>客户端主题</legend><label class="select-setting family-setting" for="interface-family-input">色系<select id="interface-family-input">${familyOptions(interfaceFamilies)}</select></label><div class="interface-themes">${Object.entries(interfaceThemes).map(([key, theme]) => `<button type="button" class="interface-theme" data-interface-theme="${key}" aria-pressed="false"><span style="background:linear-gradient(135deg,${theme.base},${theme.secondary})"></span>${theme.name}</button>`).join('')}</div></fieldset>
        <fieldset><legend>源码背景</legend><label class="select-setting family-setting" for="source-family-input">色系<select id="source-family-input" data-paper-family="leftTheme">${familyOptions(paperFamilies)}</select></label><div class="theme-options">${backgroundOptions('leftTheme')}</div></fieldset>
        <fieldset><legend>阅读背景</legend><label class="select-setting family-setting" for="reader-family-input">色系<select id="reader-family-input" data-paper-family="rightTheme">${familyOptions(paperFamilies)}</select></label><div class="theme-options">${backgroundOptions('rightTheme')}</div></fieldset>
        <div class="settings-inline-row"><button type="button" class="small-command" data-action="unify-theme">统一两栏背景</button><label class="checkbox-setting"><input id="paper-input" type="checkbox">纸张纹理</label></div>
      </div>
    </details>
    <details class="settings-accordion" data-accordion="typography">
      <summary class="settings-accordion-summary"><span class="settings-accordion-title">字体与排版</span><span class="settings-accordion-meta" data-accordion-meta="typography"></span>${icon('chevron-down')}</summary>
      <div class="settings-accordion-body">
        <fieldset class="font-category-settings">
          <legend>内容分类字体</legend>
          <div class="font-preset-bar" role="group" aria-label="字体搭配预设">${Object.entries(fontPresets).map(([key, preset]) => `<button type="button" class="small-command font-preset-button" data-font-preset="${key}" aria-pressed="false">${preset.label}</button>`).join('')}</div>
          <div class="font-category-grid">
            <label class="select-setting" for="reading-font-input">正文字体<select id="reading-font-input"><option value="book">书卷宋体</option><option value="sans">清晰黑体</option><option value="kai">楷书风格</option><option value="fangsong">古典仿宋</option><option value="rounded">现代圆黑</option></select></label>
            <label class="select-setting" for="heading-font-input">标题字体<select id="heading-font-input"><option value="inherit">跟随正文字体</option><option value="display">人文标宋</option><option value="sans">清晰黑体</option><option value="book">书卷宋体</option><option value="kai">楷书风格</option><option value="rounded">现代圆黑</option></select></label>
            <label class="select-setting" for="table-font-input">表格字体<select id="table-font-input"><option value="sans">清晰黑体</option><option value="inherit">跟随正文字体</option><option value="book">书卷宋体</option><option value="kai">楷书风格</option><option value="mono">Cascadia 等宽</option></select></label>
            <label class="select-setting" for="quote-font-input">引用与备注字体<select id="quote-font-input"><option value="sans">清晰黑体</option><option value="kai">楷书风格</option><option value="fangsong">古典仿宋</option><option value="book">书卷宋体</option><option value="inherit">跟随正文字体</option></select></label>
            <label class="select-setting" for="code-font-input">代码与公式字体<select id="code-font-input"><option value="mono">Cascadia 等宽</option><option value="jetbrains">JetBrains 编程体</option><option value="consolas">Consolas 经典等宽</option><option value="sansMono">雅黑混排等宽</option></select></label>
          </div>
        </fieldset>
        <label class="range-setting">正文字号 <output id="font-output">17 px</output><input id="font-input" type="range" min="14" max="24" step="1"></label>
        <label class="range-setting">行距 <output id="line-height-output">2.05 倍</output><input id="line-height-input" type="range" min="1.6" max="2.6" step="0.05"></label>
        <label class="range-setting">段间距 <output id="paragraph-gap-output">1.0 倍</output><input id="paragraph-gap-input" type="range" min="0.5" max="1.6" step="0.1"></label>
        <label class="range-setting">阅读宽度 <output id="reading-width-output">720 px</output><input id="reading-width-input" type="range" min="520" max="1920" step="40"></label>
        <label class="checkbox-setting"><input id="reading-full-width-input" type="checkbox">阅读区自适应铺满窗口（消除两侧留白）</label>
        <label class="range-setting">高亮不透明度 <output id="opacity-output">30%</output><input id="opacity-input" type="range" min="15" max="50" step="5"></label>
      </div>
    </details>
    <details class="settings-accordion" data-accordion="behavior">
      <summary class="settings-accordion-summary"><span class="settings-accordion-title">目录、窗口与习惯</span><span class="settings-accordion-meta" data-accordion-meta="behavior"></span>${icon('chevron-down')}</summary>
      <div class="settings-accordion-body">
        <label class="select-setting" for="outline-side-input">大纲位置<select id="outline-side-input"><option value="left">左侧</option><option value="right">右侧</option></select></label>
        <label class="checkbox-setting"><input id="outline-wrap-input" type="checkbox">目录换行</label>
        <label class="checkbox-setting"><input id="sync-input" type="checkbox">两栏同步滚动</label>
        <label class="checkbox-setting"><input id="restore-reading-input" type="checkbox">打开时恢复阅读位置</label>
        <label class="checkbox-setting"><input id="search-results-input" type="checkbox">显示搜索结果侧栏</label>
        <label class="checkbox-setting"><input id="ctrl-wheel-input" type="checkbox">Ctrl + 滚轮调整字号</label>
        <label class="checkbox-setting" id="separate-windows-setting"><input id="separate-windows-input" type="checkbox">打开 MD 时使用独立窗口</label>
        <label class="checkbox-setting"><input id="source-line-numbers-input" type="checkbox">显示源码行号与代码折叠</label>
        <label class="checkbox-setting"><input id="source-spellcheck-input" type="checkbox">开启源码英文拼写检查</label>
        <label class="checkbox-setting"><input id="focus-spotlight-input" type="checkbox">专注模式下启用段落聚光灯（淡化非当前编辑段）</label>
        <label class="checkbox-setting"><input id="reading-progress-input" type="checkbox">显示顶部阅读进度细线</label>
        <label class="checkbox-setting"><input id="compress-input" type="checkbox">插入图片时压缩至最长边 1920 px</label>
        <label class="checkbox-setting"><input id="embed-images-input" type="checkbox">保存时内嵌图片到 MD</label>
        <label class="select-setting" for="image-folder-input">本地图片归档目录<select id="image-folder-input"><option value="inklet">.inklet-assets（隐藏目录 · 默认）</option><option value="assets">assets（通用资源目录）</option><option value="doc-assets">&lt;文档名&gt;.assets（按文档独立目录）</option></select></label>
        <div class="settings-inline-row asset-maintenance-row">
          <button type="button" class="small-command" data-action="extract-embedded-images" title="将当前文档中的 data:image Base64 图片提取到本地归档目录">提取内嵌图片到本地</button>
          <button type="button" class="small-command" data-action="scan-orphan-assets" title="扫描并清理本地归档目录中未被任何同级文档引用的孤立图片">清理未引用图片…</button>
        </div>
        <div class="settings-inline-row"><button type="button" class="small-command shortcut-settings-button" data-action="shortcuts">自定义快捷键</button><div class="system-settings" ${desktop ? '' : 'hidden'}><button type="button" class="small-command" data-action="default-app">${icon('arrow-up-right')} Markdown 默认打开方式</button></div></div>
      </div>
    </details>
    <details class="settings-accordion" data-accordion="speech">
      <summary class="settings-accordion-summary"><span class="settings-accordion-title">书籍朗读</span><span class="settings-accordion-meta" data-accordion-meta="speech"></span>${icon('chevron-down')}</summary>
      <div class="settings-accordion-body">
        <fieldset class="speech-settings">
          <legend>书籍朗读</legend>
          <label class="select-setting" for="speech-provider-input">语音引擎<select id="speech-provider-input"><option value="edge">内置神经网络有声书（免配置）</option><option value="openai">外接开源 TTS 接口（OpenAI 兼容）</option></select></label>
          <label class="select-setting" for="speech-voice-input">朗读音色<select id="speech-voice-input">${renderSpeechVoiceOptions()}</select></label>
          <label class="select-setting" for="speech-pitch-input">声线语调<select id="speech-pitch-input">${speechPitches.map(([value, label]) => `<option value="${value}">${label}</option>`).join('')}</select></label>
          <label class="range-setting">朗读语速 <output id="speech-rate-output">1.00 倍</output><input id="speech-rate-input" type="range" min="0.75" max="2" step="0.05"></label>
          <label class="select-setting" for="speech-stop-mode-input">停止方式<select id="speech-stop-mode-input">${speechStopModes.map(([value, label]) => `<option value="${value}">${label}</option>`).join('')}</select></label>
          <label class="checkbox-setting"><input id="speech-skip-code-input" type="checkbox">朗读时略过行内英文代码与字段名（防拆词打断）</label>
          <div id="speech-custom-fields" class="speech-custom-fields" hidden>
            <label class="text-setting" for="speech-endpoint-input">接口地址（CosyVoice / GPT-SoVITS / Fish-Speech / Kokoro）<input id="speech-endpoint-input" type="url" placeholder="http://127.0.0.1:8000/v1/audio/speech" autocomplete="off"></label>
            <div class="speech-custom-row">
              <label class="text-setting" for="speech-model-input">模型名<input id="speech-model-input" type="text" placeholder="cosyvoice-v2" autocomplete="off"></label>
              <label class="text-setting" for="speech-custom-voice-input">音色名<input id="speech-custom-voice-input" type="text" placeholder="中文女 / alloy" autocomplete="off"></label>
            </div>
            <label class="text-setting" for="speech-api-key-input">接口密钥（可选）<input id="speech-api-key-input" type="password" placeholder="本地免密可留空" autocomplete="off"></label>
          </div>
          <div class="speech-settings-actions"><button type="button" class="small-command" data-action="speech-preview">${icon('volume-2')} 试听当前音色</button></div>
        </fieldset>
      </div>
    </details>
    <details class="settings-accordion" data-accordion="code-colors">
      <summary class="settings-accordion-summary"><span class="settings-accordion-title">代码配色</span><span class="settings-accordion-meta" data-accordion-meta="code-colors"></span>${icon('chevron-down')}</summary>
      <div class="settings-accordion-body">
        <fieldset class="code-colors-settings"><legend>代码配色</legend><label class="select-setting" for="code-color-language">编程语言<select id="code-color-language"><option value="default">所有语言</option>${codeLanguages.filter(([value]) => value !== 'plaintext').map(([value, label]) => `<option value="${value}">${label}</option>`).join('')}</select></label><div class="code-colors-grid">${Object.entries(codeColorLabels).map(([key, label]) => `<label>${label}<input type="color" data-code-color="${key}" aria-label="${label}颜色" value="${codeColorDefaults[key]}"></label>`).join('')}</div><button type="button" class="small-command" data-action="code-colors-reset">恢复代码默认配色</button></fieldset>
      </div>
    </details>
  </div><div class="dialog-footer"><button class="primary-command">完成</button></div></form></dialog>
  <dialog id="embed-warning-dialog" class="history-error-dialog" aria-labelledby="embed-warning-title"><form method="dialog"><div class="dialog-heading"><h2 id="embed-warning-title">开启图片内嵌保存</h2><button class="icon-button" value="cancel" aria-label="取消开启">${icon('x')}</button></div><div class="history-error-content"><p>开启后，保存或另存为会把本地图片写进 MD。建议先另存副本，保留原始引用。</p><p>Base64数据通常比原图片增加约三分之一体积，源码更长，部分Markdown软件和GitHub页面可能不显示。SVG及BMP会转成PNG，SVG不再保留矢量缩放特性。</p><p>明确占位引用会保留原文。缺图、无法转换或图片内嵌超限时，会提示并由你选择保留引用后保存；文档本身超限或写入失败仍会停止。关闭开关不会还原已内嵌的图片；含图片的段落可能规范化Markdown写法。</p></div><div class="dialog-footer"><button class="small-command" value="cancel">取消</button><button class="primary-command" value="enable">了解并开启</button></div></form></dialog>
  <dialog id="save-images-dialog" class="history-error-dialog" aria-labelledby="save-images-title"><form method="dialog"><div class="dialog-heading"><h2 id="save-images-title">部分图片未能内嵌</h2><button class="icon-button" value="cancel" aria-label="取消保存">${icon('x')}</button></div><div class="history-error-content"><p>继续保存会保留以下图片的原引用，正文不会丢弃；其他可读取的图片仍会内嵌。移走原图片后，这些引用可能无法显示。</p><ul id="save-image-issues"></ul></div><div class="dialog-footer"><button class="small-command" value="cancel">返回检查</button><button class="primary-command" value="save">保留原引用并保存</button></div></form></dialog>
  <dialog id="shortcuts-dialog" class="shortcuts-dialog" aria-labelledby="shortcuts-title"><form method="dialog"><div class="dialog-heading"><h2 id="shortcuts-title">自定义快捷键</h2><button class="icon-button" aria-label="关闭快捷键设置">${icon('x')}</button></div><div class="shortcuts-content" id="shortcuts-list"></div><p id="shortcut-error" role="alert"></p><div class="dialog-footer"><button type="button" class="small-command" data-action="shortcuts-reset">恢复默认</button><button type="button" class="primary-command" data-action="shortcuts-save">保存快捷键</button></div></form></dialog>
  <dialog id="export-dialog" class="export-dialog" aria-labelledby="export-title"><form id="export-form"><div class="dialog-heading"><h2 id="export-title">导出文档</h2><button type="button" class="icon-button" data-action="export-close" aria-label="关闭导出">${icon('x')}</button></div><div class="export-content">
    <label class="select-setting" for="export-format">文件格式<select id="export-format"><option value="pdf">PDF</option><option value="html">HTML</option><option value="docx">Word (.docx)</option></select></label>
    <div id="export-page-options" class="export-page-options">
      <div class="export-page-grid">
        <label class="select-setting" for="export-page-size">纸张幅面<select id="export-page-size"><option value="A4">A4（210 × 297 mm）</option><option value="Letter">Letter（8.5 × 11 in）</option><option value="A3">A3（297 × 420 mm）</option><option value="B5">B5（176 × 250 mm）</option></select></label>
        <label class="select-setting" for="export-orientation">排版方向<select id="export-orientation"><option value="portrait">纵向（Portrait）</option><option value="landscape">横向（Landscape）</option></select></label>
      </div>
      <label class="select-setting" for="export-margins">页面边距<select id="export-margins"><option value="narrow">紧凑边距（12 mm）</option><option value="normal">标准边距（18 mm）</option><option value="wide">宽阔留白（25 mm）</option></select></label>
      <label class="checkbox-setting" id="export-header-footer-row"><input id="export-header-footer" type="checkbox">显示 PDF 页眉标题与底部页码</label>
    </div>
    <label class="checkbox-setting"><input id="export-auto-toc" type="checkbox">自动在文档首部插入章节目录（TOC）</label>
    <label class="checkbox-setting"><input id="export-include-highlights" type="checkbox" checked>导出包含阅读高亮标记（取消勾选则导出洁净终稿）</label>
    <label class="checkbox-setting"><input id="export-include-highlight-summary" type="checkbox">文末附带高亮与批注汇总索引表（PDF / Word / HTML）</label>
    <div class="export-quick-actions"><button type="button" class="small-command" data-action="copy-doc-rich">复制全文为富文本</button><button type="button" class="small-command" data-action="open-share-card">生成分享长图卡片</button><button type="button" class="small-command" data-action="export-preflight-check">文档规范预检</button></div>
    <div id="export-preflight-banner" class="export-preflight-banner" role="region" aria-label="文档导出规范预检摘要" hidden></div>
    <p id="export-status" role="status"></p>
  </div><div class="dialog-footer"><button type="button" class="small-command" data-action="export-close">取消</button><button type="submit" class="primary-command" id="export-submit">导出</button></div></form></dialog>
  <dialog id="asset-cleanup-dialog" class="asset-cleanup-dialog" aria-labelledby="asset-cleanup-title"><form method="dialog"><div class="dialog-heading"><h2 id="asset-cleanup-title">本地图片资源清理</h2><button type="button" class="icon-button" data-action="asset-cleanup-close" aria-label="关闭资源清理">${icon('x')}</button></div><div class="asset-cleanup-content"><p id="asset-cleanup-summary" class="asset-cleanup-summary"></p><div id="asset-cleanup-list" class="asset-cleanup-list" role="list"></div></div><div class="dialog-footer"><button type="button" class="small-command" data-action="asset-cleanup-close">取消</button><button type="button" class="primary-command danger-primary" id="asset-cleanup-confirm" data-action="asset-cleanup-confirm">确认清理孤立图片</button></div></form></dialog>
  <dialog id="about-dialog" class="about-dialog" aria-labelledby="about-title"><form method="dialog">
    <div class="dialog-heading"><h2 id="about-title">软件说明</h2><button class="icon-button" aria-label="关闭软件说明">${icon('x')}</button></div>
    <div class="about-content">
      <div class="about-overview">
        <div class="about-meta">
          <div class="about-product"><img src="/inklet.png?v=transparent-20261009" width="64" height="64" alt=""><div><strong>Inklet 墨点</strong><span>${releaseNotes[0][0]}</span></div></div>
          <dl class="about-details">
            <div><dt>软件编写作者</dt><dd>达芬奇Vincent</dd></div>
            <div><dt>联系方式</dt><dd><span>微信号</span> <code class="contact-id">seveniear_7</code></dd></div>
            <div><dt>产品官方主页</dt><dd><button type="button" class="about-link-button" data-action="open-release-page" title="打开 Inklet 墨点官方独立发布页 (qingyumin.github.io/inklet)">官方发布页 ↗</button></dd></div>
            <div><dt>自动版本提示</dt><dd class="about-update-controls"><label class="about-auto-update"><input type="checkbox" id="auto-update-input" checked><span>自动提示</span></label><button type="button" class="about-update-button" id="check-update-button" data-action="check-update">检查新版</button><span class="about-update-status" id="about-update-status" hidden></span></dd></div>
          </dl>
        </div>
        <figure class="about-support" aria-label="赞赏支持">
          <img class="about-support-qr" src="/appreciate.png" width="128" height="113" alt="微信赞赏码">
        </figure>
      </div>
      <section class="about-updates" aria-labelledby="about-updates-title"><h3 id="about-updates-title">版本更新</h3><div class="release-notes" tabindex="0" role="region" aria-label="版本更新记录"><table class="release-table"><thead><tr><th scope="col">版本</th><th scope="col">更新内容</th><th scope="col">日期</th></tr></thead><tbody>${releaseNotes.map(([version, summary, date]) => `<tr><td class="release-version">${version}</td><td class="release-summary">${summary}</td><td class="release-date">${date ? `<time datetime="${date}">${date}</time>` : '未记录'}</td></tr>`).join('')}</tbody></table></div></section>
    </div>
    <div class="dialog-footer"><button class="primary-command">关闭</button></div>
  </form></dialog>
  <dialog id="update-dialog" class="update-dialog" aria-labelledby="update-dialog-title">
    <div class="dialog-heading update-dialog-heading">
      <div class="update-title-group">
        <img class="update-brand-icon" src="/inklet.png?v=transparent-20261009" width="28" height="28" alt="">
        <h2 id="update-dialog-title">发现新版本</h2>
        <span class="update-version-pill" id="update-version-badge">v${releaseNotes[0][0]}</span>
      </div>
      <button type="button" class="icon-button" id="update-close-icon" data-action="update-later" aria-label="关闭更新提示">${icon('x')}</button>
    </div>
    <div class="update-dialog-body">
      <p class="update-meta-line" id="update-meta-line">当前版本 v${releaseNotes[0][0]} · 便携包原地热更新（自动保留工作空间与未保存手稿）</p>
      <div class="update-notes-card">
        <div class="update-notes-header">
          <span>本次更新亮点</span>
          <time id="update-published-at"></time>
        </div>
        <ul class="update-notes-list" id="update-notes-list"></ul>
      </div>
      <div class="update-security-banner" id="update-security-banner" data-state="ready">
        <div class="update-security-row">
          <span class="update-security-text" id="update-security-text">✓ RSA-2048 官方签名与 SHA-256 完整性核验 · 自动备份回滚保护</span>
          <span class="update-progress-percent" id="update-progress-percent" hidden>0%</span>
        </div>
        <div class="update-progress-track" id="update-progress-track" hidden>
          <div class="update-progress-fill" id="update-progress-fill" style="width:0%"></div>
        </div>
      </div>
    </div>
    <div class="dialog-footer update-dialog-footer">
      <button type="button" class="update-page-link" data-action="open-release-page">前往官方发布页 ↗</button>
      <div class="update-footer-actions">
        <button type="button" class="small-command" id="update-later-button" data-action="update-later">稍后再说</button>
        <button type="button" class="primary-command" id="update-now-button" data-action="update-now" autofocus>立即一键升级</button>
      </div>
    </div>
  </dialog>
  <dialog id="edit-dialog" class="edit-dialog"><form id="edit-form"><div class="dialog-heading"><h2 id="edit-title"></h2><button type="button" data-action="edit-close" class="icon-button" aria-label="关闭编辑">${icon('x')}</button></div><div class="edit-content" id="edit-content"></div><div class="dialog-footer"><button type="button" class="small-command" data-action="edit-close">取消</button><button type="submit" class="primary-command">确定</button></div></form></dialog>
  <dialog id="external-dialog" class="external-dialog" aria-labelledby="external-title"><form method="dialog"><div class="dialog-heading"><h2 id="external-title">磁盘版本</h2><button class="icon-button" aria-label="关闭磁盘版本">${icon('x')}</button></div><div class="external-preview-content"><textarea id="external-preview" aria-label="磁盘文件内容" readonly spellcheck="false"></textarea></div><div class="dialog-footer"><button class="small-command">保留当前</button><button type="button" class="primary-command" data-action="external-adopt">采用磁盘版本</button></div></form></dialog>
  <dialog id="image-dialog" class="image-dialog"><div class="dialog-heading"><h2 id="image-title">图片</h2><button class="icon-button" data-action="image-close" aria-label="关闭图片">${icon('x')}</button></div><img id="image-preview" alt="图片预览"></dialog>
  <dialog id="diagram-dialog" class="diagram-dialog" aria-labelledby="diagram-title"><div class="dialog-heading"><div class="diagram-title-group"><h2 id="diagram-title">图表</h2><span id="diagram-gallery-counter" class="diagram-gallery-counter" hidden></span><span id="diagram-dimensions" class="diagram-dimensions" hidden></span></div><div class="diagram-view-controls">${button('chevron-left', '上一张图片 (←)', 'diagram-prev', 'hidden')}${button('chevron-right', '下一张图片 (→)', 'diagram-next', 'hidden')}${button('refresh-cw', '顺时针旋转 90° (R)', 'diagram-rotate', 'hidden')}<button type="button" class="small-command diagram-backdrop-btn" data-action="diagram-backdrop" title="循环切换预览背景：主题纸色 / 透明棋盘 / 深黑 / 纯白 (B)">背景: 主题</button>${button('zoom-out', '缩小图表', 'diagram-zoom-out')}<output id="diagram-zoom">100%</output>${button('zoom-in', '放大图表', 'diagram-zoom-in')}${button('maximize', '适应宽度', 'diagram-fit')}<span class="tool-separator"></span><button type="button" class="small-command diagram-export-btn" data-action="diagram-export-svg" title="导出图表为矢量 SVG 文件" aria-label="导出 SVG">导出 SVG</button><button type="button" class="small-command diagram-export-btn" data-action="diagram-export-png" title="导出图表为 2x 高清 PNG 文件" aria-label="导出 PNG">导出 PNG</button>${button('copy', '复制高清 PNG', 'diagram-copy-png')}${button('code-2', '编辑图表源码', 'diagram-source')}${button('x', '关闭图表', 'diagram-close')}</div></div><div id="diagram-viewport" class="diagram-viewport" data-backdrop="theme" tabindex="0" aria-label="图表浏览区"><div id="diagram-stage"></div></div></dialog>
  <dialog id="mindmap-dialog" class="mindmap-dialog" aria-labelledby="mindmap-title"><div class="dialog-heading"><h2 id="mindmap-title">章节结构思维导图</h2><div class="diagram-view-controls"><span class="mindmap-stats" id="mindmap-stats"></span><button type="button" class="icon-button" data-mindmap-zoom="out" title="缩小导图" aria-label="缩小导图">${icon('zoom-out')}</button><button type="button" class="small-command mindmap-zoom-reset" data-mindmap-zoom="reset" id="mindmap-zoom-label" title="重置缩放">100%</button><button type="button" class="icon-button" data-mindmap-zoom="in" title="放大导图" aria-label="放大导图">${icon('zoom-in')}</button><span class="tool-separator"></span><button type="button" class="icon-button" data-action="close-mindmap" title="关闭思维导图" aria-label="关闭思维导图">${icon('x')}</button></div></div><div id="mindmap-viewport" class="mindmap-viewport" tabindex="0" aria-label="思维导图浏览区"><div id="mindmap-stage" class="mindmap-stage"></div></div></dialog>
  <dialog id="share-card-dialog" class="share-card-dialog" aria-labelledby="share-card-title"><div class="dialog-heading"><h2 id="share-card-title">生成分享长图卡片</h2><div class="share-card-theme-group" role="group" aria-label="卡片主题"><button type="button" class="small-command share-card-theme-btn active" data-card-theme-option="jade" aria-pressed="true">竹青纸笺</button><button type="button" class="small-command share-card-theme-btn" data-card-theme-option="warm" aria-pressed="false">暖米宣纸</button><button type="button" class="small-command share-card-theme-btn" data-card-theme-option="dark" aria-pressed="false">玄墨夜读</button><span class="tool-separator"></span><button type="button" class="icon-button" data-action="share-card-close" aria-label="关闭分享卡片">${icon('x')}</button></div></div><div class="share-card-viewport"><article class="share-card-sheet" id="share-card-sheet" data-card-theme="jade"><header class="share-card-header"><span class="share-card-doc-title" id="share-card-doc-title"></span><time class="share-card-date" id="share-card-date"></time></header><div class="share-card-body" id="share-card-body"></div><footer class="share-card-footer"><span class="share-card-brand">Inklet 墨点 · 沉浸式读写工作台</span><span class="share-card-wordcount" id="share-card-wordcount"></span></footer></article></div><div class="dialog-footer"><button type="button" class="small-command" data-action="share-card-copy-rich">复制卡片富文本</button><button type="button" class="primary-command" data-action="share-card-download">导出高清 PNG 卡片</button></div></dialog>
  <dialog id="command-palette-dialog" class="command-palette-dialog" aria-labelledby="command-palette-title">
    <div class="command-palette-header">
      <span class="command-palette-icon" aria-hidden="true">${icon('terminal')}</span>
      <input type="search" id="command-palette-input" class="command-palette-input" placeholder="输入命令、排版动作，输入 # 跳章节，输入 @ 跳高亮标记…" aria-label="搜索命令或章节" autocomplete="off" spellcheck="false">
      <kbd class="command-palette-esc">Esc</kbd>
      <button type="button" class="icon-button" data-action="command-palette-close" aria-label="关闭命令面板">${icon('x')}</button>
    </div>
    <div id="command-palette-list" class="command-palette-list" role="listbox" aria-label="可用命令列表"></div>
    <div class="command-palette-footer" id="command-palette-title">
      <span><kbd>↑↓</kbd> 选择 · <kbd>Enter</kbd> 执行 · <kbd>#</kbd> 章节 · <kbd>@</kbd> 高亮标记</span>
      <span id="command-palette-count"></span>
    </div>
  </dialog>
  <dialog id="workspace-marks-dialog" class="workspace-marks-dialog" aria-labelledby="workspace-marks-title">
    <form method="dialog">
      <div class="dialog-heading">
        <h2 id="workspace-marks-title">${icon('highlighter')}<span>工作区跨文档高亮与批注汇总中心</span></h2>
        <button class="icon-button" aria-label="关闭跨文档批注汇总">${icon('x')}</button>
      </div>
      <div class="workspace-marks-toolbar">
        <div class="workspace-marks-search-box">
          ${icon('search')}
          <input type="search" id="workspace-marks-search" class="workspace-marks-search" placeholder="检索跨文档摘录原文、批注或书签..." aria-label="检索跨文档高亮与批注" autocomplete="off">
        </div>
        <select id="workspace-marks-color" class="workspace-marks-color" aria-label="按高亮颜色筛选跨文档标记">
          <option value="all">全部颜色与书签</option>
          <option value="notes">仅含批注项</option>
          <option value="bookmarks">仅页内书签</option>
          <option value="yellow">明黄高亮</option>
          <option value="green">青绿高亮</option>
          <option value="blue">天蓝高亮</option>
          <option value="pink">珊瑚高亮</option>
          <option value="purple">丁香高亮</option>
        </select>
        <button type="button" class="small-command" id="workspace-marks-copy-btn" data-action="copy-workspace-highlights-markdown">${icon('copy')}<span>复制全部摘录</span></button>
      </div>
      <div id="workspace-marks-summary" class="workspace-marks-summary" role="status"></div>
      <div id="workspace-marks-list" class="workspace-marks-list" role="list"></div>
      <div class="dialog-footer">
        <span class="workspace-marks-hint">点击任意条目即可自动切换文档并精准定位到对应段落</span>
        <button class="primary-command">关闭</button>
      </div>
    </form>
  </dialog>
  <div id="word-stats-popover" class="word-stats-popover" role="region" aria-label="字数与阅读时长统计" hidden>
    <div class="word-stats-header">
      <strong>文档字数与阅读统计</strong>
      <button type="button" class="icon-button" data-action="close-word-stats" aria-label="关闭字数统计">${icon('x')}</button>
    </div>
    <div id="word-stats-selection-banner" class="word-stats-selection-banner" hidden></div>
    <div class="word-stats-grid" id="word-stats-grid"></div>
    <div class="word-stats-footer" id="word-stats-footer"></div>
  </div>
  <div id="highlight-index-popover" class="highlight-index-popover" role="region" aria-label="阅读高亮标记索引" hidden>
    <div class="highlight-index-header">
      <strong>高亮标记索引 <span id="highlight-index-count" class="highlight-index-badge">0</span></strong>
      <div class="highlight-index-actions">
        <div class="highlight-nav-step-group" role="group" aria-label="顺序跳转高亮标记">
          <button type="button" class="icon-button highlight-nav-step-btn" data-action="highlight-nav-prev" title="上一处高亮/批注 (Alt+[)" aria-label="上一处高亮或批注">${icon('chevron-up')}</button>
          <button type="button" class="icon-button highlight-nav-step-btn" data-action="highlight-nav-next" title="下一处高亮/批注 (Alt+])" aria-label="下一处高亮或批注">${icon('chevron-down')}</button>
        </div>
        <button type="button" class="small-command highlight-copy-excerpts-btn" id="highlight-copy-excerpts-btn" data-action="copy-highlights-markdown" title="按章节分组复制当前筛选的高亮标记与批注为 Markdown 摘录" hidden>${icon('copy')}<span>复制摘录</span></button>
        <button type="button" class="icon-button" data-action="close-highlight-index" aria-label="关闭高亮索引">${icon('x')}</button>
      </div>
    </div>
    <div class="highlight-index-search-row" id="highlight-index-search-row">
      ${icon('search')}
      <input type="search" id="highlight-index-search" class="highlight-index-search" placeholder="筛选摘录文字、批注或书签..." aria-label="筛选高亮与批注" autocomplete="off">
    </div>
    <div id="highlight-index-toolbar" class="highlight-index-toolbar" hidden>
      <div id="highlight-filter-pills" class="highlight-filter-pills" role="group" aria-label="按高亮颜色筛选"></div>
      <div id="highlight-batch-recolor" class="highlight-batch-recolor" role="group" aria-label="一键批量换色"></div>
    </div>
    <div id="highlight-index-list" class="highlight-index-list" role="list"></div>
  </div>
  <div id="folder-context-menu" class="folder-context-menu" role="menu" aria-label="文件夹节点菜单" hidden>
    <button type="button" role="menuitem" data-folder-menu="open">${icon('file-text')}<span>打开文档</span></button>
    <button type="button" role="menuitem" data-folder-menu="new-file">${icon('file-plus-2')}<span>新建 Markdown 文档</span></button>
    <button type="button" role="menuitem" data-folder-menu="new-dir">${icon('folder-plus')}<span>新建子文件夹</span></button>
    <div class="folder-context-divider"></div>
    <button type="button" role="menuitem" data-folder-menu="rename">${icon('pencil')}<span>重命名…</span></button>
    <button type="button" role="menuitem" data-folder-menu="reveal">${icon('external-link')}<span>在资源管理器中显示</span></button>
    <div class="folder-context-divider"></div>
    <button type="button" role="menuitem" class="danger" data-folder-menu="delete">${icon('trash-2')}<span>删除…</span></button>
  </div>
  <div class="table-tools" id="table-tools" role="toolbar" hidden aria-label="表格操作">
    <div class="table-tools-group" role="group" aria-label="列对齐与排序">
      ${button('align-left', '当前列左对齐', 'table-align-left', 'data-table-align="left" aria-pressed="false"')}
      ${button('align-center', '当前列居中对齐', 'table-align-center', 'data-table-align="center" aria-pressed="false"')}
      ${button('align-right', '当前列右对齐', 'table-align-right', 'data-table-align="right" aria-pressed="false"')}
      <button type="button" class="table-tool-pill" data-action="table-sort-asc" title="按当前列升序排列（更新 Markdown）" aria-label="按当前列升序排列">升序↑</button>
      <button type="button" class="table-tool-pill" data-action="table-sort-desc" title="按当前列降序排列（更新 Markdown）" aria-label="按当前列降序排列">降序↓</button>
      <button type="button" class="table-tool-pill" data-action="table-reset-colwidth" title="恢复自动列宽（也可双击列边线重置）" aria-label="重置列宽" hidden>重置列宽</button>
    </div>
    <span class="tool-separator"></span>
    <div class="table-tools-group" role="group" aria-label="插入与删除行列">
      <button type="button" class="table-tool-pill" data-action="row-add-before" title="上方插入行" aria-label="上方插入行">↑+行</button>
      <button type="button" class="table-tool-pill" data-action="row-add" title="下方插入行" aria-label="下方插入行">↓+行</button>
      <button type="button" class="table-tool-pill" data-action="column-add-before" title="左侧插入列" aria-label="左侧插入列">←+列</button>
      <button type="button" class="table-tool-pill" data-action="column-add" title="右侧插入列" aria-label="右侧插入列">→+列</button>
      <button type="button" class="table-tool-pill danger" data-action="row-delete" title="删除当前行" aria-label="删除当前行">-行</button>
      <button type="button" class="table-tool-pill danger" data-action="column-delete" title="删除当前列" aria-label="删除当前列">-列</button>
    </div>
    <span class="tool-separator"></span>
    <div class="table-tools-group" role="group" aria-label="复制与更多维护">
      <button type="button" class="table-tool-pill" data-action="table-copy-tsv" title="复制为 TSV（可直接粘贴到 Excel / 飞书表格）" aria-label="复制表格为 TSV">${icon('copy')}<span>TSV</span></button>
      <button type="button" id="table-col-stats" class="table-col-stats" data-action="table-copy-stats" title="点击复制统计摘要" aria-label="数值统计摘要（点击复制）" hidden></button>
      <button type="button" class="table-tool-pill table-more-trigger" id="table-more-trigger" data-action="table-more-toggle" title="展开更多表格维护工具（移动、查重、去重、格式化、转置、导出与清理）" aria-label="更多表格工具" aria-haspopup="menu" aria-expanded="false"><span>更多</span>${icon('chevron-down')}</button>
      ${button('trash-2', '删除整张表格', 'table-delete', 'class="icon-button danger-icon"')}
    </div>
    <div class="table-more-menu" id="table-more-menu" role="menu" aria-label="更多表格维护工具">
      <div class="table-more-section table-more-recent-section" id="table-more-recent-section" hidden>
        <span class="table-more-section-label">最近使用</span>
        <div class="table-more-section-items" id="table-more-recent-items"></div>
      </div>
      <div class="table-more-section">
        <span class="table-more-section-label">行列移动与克隆</span>
        <div class="table-more-section-items">
          <button type="button" class="table-tool-pill" data-action="row-move-up" title="当前行上移 (Alt+↑)" aria-label="当前行上移">↑移</button>
          <button type="button" class="table-tool-pill" data-action="row-move-down" title="当前行下移 (Alt+↓)" aria-label="当前行下移">↓移</button>
          <button type="button" class="table-tool-pill" data-action="column-move-left" title="当前列左移 (Alt+Shift+←)" aria-label="当前列左移">←移</button>
          <button type="button" class="table-tool-pill" data-action="column-move-right" title="当前列右移 (Alt+Shift+→)" aria-label="当前列右移">→移</button>
          <button type="button" class="table-tool-pill" data-action="table-duplicate-row" title="克隆当前行到下方 (Alt+Shift+↓)" aria-label="克隆当前行">复行</button>
        </div>
      </div>
      <div class="table-more-section">
        <span class="table-more-section-label">视图与结构变换</span>
        <div class="table-more-section-items">
          <button type="button" class="table-tool-pill" data-action="table-view-sort" title="只读视图排序（不改动 Markdown 源码，循环切换：升序 / 降序 / 原序）" aria-label="视图排序" aria-pressed="false">视图⇅</button>
          <button type="button" class="table-tool-pill" data-action="table-freeze-col" title="横向滚动时冻结首列" aria-label="冻结首列" aria-pressed="false">冻结首列</button>
          <button type="button" class="table-tool-pill" data-action="table-swap-header" title="互换表头与首行数据（保留列对齐方式，Ctrl+Z 可撤销）" aria-label="首行与表头互换">首行↔表头</button>
          <button type="button" class="table-tool-pill" data-action="table-transpose" title="一键转置整张表格行列（R×C ↔ C×R，保留单元格内行内格式，Ctrl+Z 可撤销）" aria-label="行列转置">转置</button>
          <button type="button" class="table-tool-pill" data-action="table-unify-align" title="将全表所有列统一设为当前列的对齐方式（Ctrl+Z 可撤销）" aria-label="统一全表列对齐">统一对齐</button>
        </div>
      </div>
      <div class="table-more-section">
        <span class="table-more-section-label">列数据清洗与格式化</span>
        <div class="table-more-section-items">
          <button type="button" class="table-tool-pill" data-action="table-highlight-duplicates" title="标记当前列重复值单元格（只读视图标记，不改动 Markdown 源码）" aria-label="标记当前列重复值" aria-pressed="false">查重</button>
          <button type="button" class="table-tool-pill" data-action="table-dedup-column" title="按当前列去重并仅保留首次出现的唯一行（自动跳过空白键并移除多余空行，Ctrl+Z 可撤销）" aria-label="按当前列去重">去重</button>
          <button type="button" class="table-tool-pill" data-action="table-number-column" title="为当前列数据行一键生成连续序号 1, 2, 3…（按住 Shift 点击生成补零序号 01, 02…，Ctrl+Z 可撤销）" aria-label="当前列自动编号">编号</button>
          <button type="button" class="table-tool-pill" data-action="table-fill-blanks" title="一键为空白单元格填入占位符 —（支持局部选区或整表，Ctrl+Z 可撤销）" aria-label="填充空白单元格">补空位</button>
          <button type="button" class="table-tool-pill" data-action="table-format-numbers" title="将当前列数值统一格式化为千分位（自动跳过年份与编号，Ctrl+Z 可撤销）" aria-label="当前列千分位格式化">千分位</button>
          <button type="button" class="table-tool-pill" data-action="table-code-column" title="为当前列数据单元格批量添加/移除行内代码反引号（自动跳过空白与占位符，Ctrl+Z 可撤销）" aria-label="当前列批量代码标记">代码列</button>
          <button type="button" class="table-tool-pill" data-action="table-affix-column" title="为当前列数据单元格批量添加或剥离前后缀（如 ￥ / $ / % / ms，Ctrl+Z 可撤销）" aria-label="当前列批量前后缀" aria-expanded="false">前后缀</button>
          <button type="button" class="table-tool-pill" data-action="table-case-column" title="循环转换当前列文本大小写与去多余空格（大写 → 小写 → 首字母大写，Ctrl+Z 可撤销）" aria-label="当前列大小写转换">大小写</button>
          <button type="button" class="table-tool-pill" data-action="table-trim-column" title="清理当前列数据单元格首尾空白与连续空格（Ctrl+Z 可撤销）" aria-label="当前列清理空白">去空</button>
        </div>
      </div>
      <div class="table-more-section">
        <span class="table-more-section-label">复制与批量清理</span>
        <div class="table-more-section-items">
          <button type="button" class="table-tool-pill" data-action="table-copy-row" title="复制当前行内容为 TSV（支持多行选区）" aria-label="复制当前行">拷行</button>
          <button type="button" class="table-tool-pill" data-action="table-copy-column" title="复制当前列内容（多列选区时复制为 TSV）" aria-label="复制当前列">拷列</button>
          <button type="button" class="table-tool-pill" data-action="table-copy-csv" title="复制为标准 CSV" aria-label="复制表格为 CSV">CSV</button>
          <button type="button" class="table-tool-pill" data-action="table-copy-md" title="复制整张表格为 Markdown" aria-label="复制表格为 Markdown">MD</button>
          <button type="button" class="table-tool-pill" data-action="table-clear-row" title="清空当前行数据（保留行列结构，支持多行选区，Ctrl+Z 可撤销）" aria-label="清空当前行数据">清行</button>
          <button type="button" class="table-tool-pill" data-action="table-clear-column" title="清空当前列数据（保留表头与列对齐，Ctrl+Z 可撤销）" aria-label="清空当前列数据">清列</button>
          <button type="button" class="table-tool-pill" data-action="table-compact-empty-rows" title="一键移除表内所有空白数据行（保留表头，Ctrl+Z 可撤销）" aria-label="移除表内空行">去空行</button>
        </div>
      </div>
    </div>
    <form class="table-affix-editor" id="table-affix-editor" hidden>
      <div class="table-affix-presets" role="group" aria-label="快捷前后缀">
        <button type="button" class="table-tool-pill" data-table-affix-preset="%" title="切换百分号后缀 (%)">%</button>
        <button type="button" class="table-tool-pill" data-table-affix-preset="￥|" title="切换人民币前缀 (￥)">￥</button>
        <button type="button" class="table-tool-pill" data-table-affix-preset="$|" title="切换美元前缀 ($)">$</button>
        <button type="button" class="table-tool-pill" data-table-affix-preset="| ms" title="切换毫秒单位后缀 ( ms)">ms</button>
        <button type="button" class="table-tool-pill" data-table-affix-preset="| 元" title="切换元单位后缀 ( 元)">元</button>
      </div>
      <input type="text" id="table-affix-prefix" class="table-affix-input" placeholder="前缀 (如 ￥)" aria-label="列单元格前缀" autocomplete="off" spellcheck="false">
      <input type="text" id="table-affix-suffix" class="table-affix-input" placeholder="后缀 (如 %)" aria-label="列单元格后缀" autocomplete="off" spellcheck="false">
      <button type="submit" class="table-tool-pill primary" data-table-affix-apply title="为当前列应用或剥离前后缀 (Enter)">应用/剥离</button>
      <button type="button" class="table-tool-pill" data-action="table-affix-cancel" title="关闭前后缀面板 (Esc)">收起</button>
    </form>
  </div>
  <input type="file" id="image-input" accept="image/png,image/jpeg,image/webp,image/gif,image/bmp" multiple hidden>
  <div id="toast" role="status" hidden></div>
`;
createIcons({ icons: iconSet, attrs: { 'stroke-width': 1.7 } });
const startupState = await helloPromise;
const startupSession = startupState.session || null;
const startupDocument = startupSession ? { ...startupSession.info, id: startupSession.documentId, text: startupSession.session.source } : startupState.document || (desktop ? { name: '未命名.md', text: '' } : { name: '写作手记.md', text: sample });
let documentSession = startupSession ? DocumentSession.restore(startupSession.session) : new DocumentSession(startupDocument.text || '');
const startupHighlights = restoreHighlights(documentSession.source, startupDocument.annotations?.marks, !!startupDocument.hash && startupDocument.annotations?.textHash === startupDocument.hash);
if (!startupSession) { documentSession.highlights = startupHighlights.highlights; documentSession.unresolved = startupHighlights.unresolved; }
let settings = { leftTheme: 'white', rightTheme: 'white', backgroundPaletteVersion: 1, interfaceTheme: 'jade', ctrlWheelZoom: true, separateWindows: false, embedImages: false, imageFolderMode: 'inklet', sourceLineNumbers: true, sourceSpellcheck: false, focusSpotlight: false, showReadingProgress: true, toolbarCompact: false, exportPageSize: 'A4', exportOrientation: 'portrait', exportMargins: 'normal', exportHeaderFooter: false, exportAutoToc: false, exportIncludeHighlights: true, exportIncludeHighlightSummary: false, restoreReadingPosition: false, autoCheckUpdate: true, fontSize: 18, readingFont: 'book', headingFont: 'inherit', tableFont: 'sans', quoteFont: 'sans', codeFont: 'mono', lineHeight: 2.05, paragraphGap: 1, readingWidth: 720, readingFullWidth: false, paperTexture: true, opacity: 0.3, source: defaultSourceEnabled, rich: true, sidebar: true, outlineSide: 'left', outlineWrap: true, shortcuts: {}, focus: false, typewriter: false, syncScroll: true, searchResults: false, compress: false, speechVoice: defaultSpeechVoice, speechRate: defaultSpeechRate, speechPitch: defaultSpeechPitch, speechStopMode: 'continuous', speechSkipCode: true, speechProvider: 'edge', speechEndpoint: '', speechModel: 'tts-1', speechCustomVoice: 'alloy', speechApiKey: '' };
settings = { ...settings, ...startupState.settings, typewriter: false };
if (!settings.shortcuts || validateShortcuts(settings.shortcuts)) settings.shortcuts = {};
if (startupState.settings && startupState.settings.backgroundPaletteVersion === undefined) {
  const legacyReading = { gray: 'paper', cyan: 'cyan', ink: 'ink-paper' };
  const rawRight = startupState.settings?.rightTheme;
  settings.rightTheme = legacyReading[rawRight] || (themes[rawRight] ? rawRight : 'white');
  if (startupState.settings?.unifiedPaper) settings.leftTheme = settings.rightTheme;
}
settings.backgroundPaletteVersion = 1;
delete settings.unifiedPaper;
if (!desktop && window.innerWidth < 760 && startupState.settings?.source === undefined) { settings.source = false; settings.sidebar = false; }
{
  const initialMode = settings.source && settings.rich ? 'split' : settings.source ? 'source' : settings.rich ? 'rich' : 'empty';
  const srcPane = document.querySelector('.source-pane');
  const rchPane = document.querySelector('.rich-pane');
  const splt = document.querySelector('#splitter');
  const wrk = document.querySelector('#workspace');
  const seg = document.querySelector('.view-segment-group');
  if (srcPane) srcPane.hidden = !settings.source;
  if (rchPane) rchPane.hidden = !settings.rich;
  if (splt) splt.hidden = !(settings.source && settings.rich);
  if (wrk) wrk.classList.toggle('one-pane', !(settings.source && settings.rich));
  if (seg) seg.dataset.viewMode = initialMode;
}
let documentInfo = { name: startupDocument.name, path: startupDocument.path || null, hash: startupDocument.hash || null, ...(startupDocument.readingPosition !== undefined ? { readingPosition: startupDocument.readingPosition } : {}) };
let savedRevision = startupSession ? startupSession.savedRevision : startupDocument.restored ? -1 : 0;
let activePane = 'rich';
let selection = { from: 0, to: 0 };
let results = [];
let paintedResults = [];
let totalResults = 0;
let selectedResult = -1;
let searchCursor = null;
let pendingSearchStep = 0;
let resultsRevision = -1;
let searchFailed = false;
let searching = false;
let searchGroups = [];
let searchId = 0;
let searchTimer;
let outlineTimer;
let outlineIdleHandle = null;
const LARGE_DOC_IDLE_THRESHOLD = 40000;
let pendingWordCountDoc = null;
let wordCountIdleHandle = null;
let wordCountIdleKind = null;
let wordCountScheduleRuns = 0;
let outlineEntries = [];
let outlineItems = [];
let outlineModel = null;
let activeOutlineItem = null;
let outlineFollowFrame = null;
let outlineMaxDepth = 0;
let outlineStateLoadedKey = '';
const OUTLINE_DEPTH_STORAGE_KEY = 'inklet:outlineDepthMap:v1';
const BOOKMARKS_STORAGE_KEY = 'inklet:bookmarks:v1';
let currentDocBookmarks = [];
let bookmarksLoadedKey = '';
let jumpHistoryBack = [];
let jumpHistoryForward = [];
let jumpRestoring = false;
let sidebarDrag = null;
let sidebarResizeFrame = null;
let recoveryWriter;
const workspaceEnabled = startupState.workspace === true || !desktop;
const multipleWindows = desktop && startupState.multipleWindows === true;
let incomingTransfer = startupState.transfer || null;
let detaching = null;
let draggingFile = false;
let dragCandidate = null;
let suppressWorkspaceClickUntil = 0;
let releaseWindowGate;
let windowGate = incomingTransfer ? new Promise(resolve => { releaseWindowGate = resolve; }) : Promise.resolve();
let recoveryDocumentId = startupDocument.id || crypto.randomUUID().replaceAll('-', '');
selectDocument(recoveryDocumentId);
const workspace = new DocumentWorkspace({
  load: entry => call('loadDocument', { documentId: entry.id }),
  write: (id, snapshot) => call('storeSession', { documentId: id, snapshot }),
  read: id => call('readSession', { documentId: id }),
  beforeActivate: id => workspaceEnabled ? call('activateDocument', { documentId: id }) : Promise.resolve(),
});
for (const info of startupState.documents || []) workspace.add(info);
const initialEntry = workspace.add({ id: recoveryDocumentId, ...documentInfo });
initialEntry.state = { ...createDocumentState(startupDocument), ...startupSession, session: documentSession, savedRevision };
initialEntry.placeholder = startupDocument.placeholder === true;
workspace.activeId = recoveryDocumentId;
let workspaceBusy = false;
let closingWorkspace = false;
let imageImportBusy = false;
let pendingDocumentId = null;
let workspaceListSignature = '';
let workspaceRenderedActiveId = null;
let navigationTab = workspaceEnabled ? 'workspace' : 'outline';
let recoveryState = 'idle';
let codeColorScope = 'default';
let exportController;
let exportImageConfirmation;
let externalSnapshot;
let externalRefreshBusy = false;
let externalRefreshQueued = false;
let externalRetry = 0;
let externalTimer;
let composing = false;
let externalPreviewSnapshot;
let statusTimer;
let saving = false;
let embeddingSave = false;
let scrollSync;
let readingTracker;
let readingRestoreRequest = 0;
let dialogApply;
let toastTimer;
let readOnlyRecovery = null;
let openingHistory = false;
let diagramZoom = .8;
let diagramSize = null;
let diagramRequest = 0;
let diagramEdit;
let searchWorker = null;
function ensureSearchWorker() {
  if (!searchWorker || searchFailed) {
    searchWorker = new Worker(new URL('./search-worker.js', import.meta.url), { type: 'module' });
    searchWorker.onmessage = receiveSearchResults;
    searchWorker.onerror = handleSearchFailure;
    searchWorker.addEventListener('messageerror', handleSearchFailure);
    searchWorker.postMessage({ type: 'document', source: documentSession.source, revision: documentSession.revision });
    searchFailed = false;
  }
  return searchWorker;
}
const find = selector => document.querySelector(selector);
const matchesForSource = () => paintedResults;
const matchesForRich = () => paintedResults;
const selectedMatchIndex = () => selectedResult;
const common = {
  source: documentSession.source, marks: () => documentSession.highlights,
  codeColors: () => settings.codeColors || {},
  undo: () => history('undo'), redo: () => history('redo'), save: () => save(), search: () => toggleSearch(true),
  focus: pane => { activePane = pane; scheduleOutlineFollow(); }, selection: setSelection, typewriter: () => settings.typewriter,
  paste: event => pasteImages(event), drop: event => dropFiles(event), scroll: pane => synchronizeScroll(pane),
};
const sourceEditor = new LazySourceEditor(find('#source-editor'), { ...common, matches: matchesForSource, selectedMatchIndex, change: changes => {
  for (const change of [...changes].reverse()) changeDocument(change, 'source');
}, codeColors: () => paneCodeColors(settings.leftTheme, settings.codeColors), dark: () => themes[settings.leftTheme]?.family === 'dark', lineNumbers: () => settings.sourceLineNumbers !== false, spellcheck: () => settings.sourceSpellcheck === true });
if (settings.source) {
  await sourceEditor.ensureLoaded();
}
let activeImageTarget = null;
let pinnedImageTarget = null;
let imageToolsHideTimer = null;
function hideImageTools(forceClearPin = false) {
  clearTimeout(imageToolsHideTimer);
  if (forceClearPin) {
    if (pinnedImageTarget?.dom) delete pinnedImageTarget.dom.dataset.imageSelected;
    pinnedImageTarget = null;
  } else if (pinnedImageTarget?.dom?.isConnected) {
    activeImageTarget = pinnedImageTarget;
    syncImageToolsState();
    return;
  }
  activeImageTarget = null;
  const bar = find('#image-tools');
  if (bar) bar.hidden = true;
}
function syncImageToolsState() {
  const bar = find('#image-tools');
  if (!bar || !activeImageTarget?.dom?.isConnected) { hideImageTools(true); return; }
  const width = activeImageTarget.dom.dataset.imageWidth || '80';
  const align = activeImageTarget.dom.dataset.imageAlign || 'center';
  for (const btn of bar.querySelectorAll('[data-image-width-action]')) {
    const active = btn.dataset.imageWidthAction === width;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
  }
  for (const btn of bar.querySelectorAll('[data-image-align-action]')) {
    const active = btn.dataset.imageAlignAction === align;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
  }
  const rawSrc = String(activeImageTarget.getAttrs?.()?.src || '');
  const isNonLocal = !rawSrc || /^(data:|https?:|javascript:|\/\/)/i.test(rawSrc);
  const isSvgAsset = /\.svg(?:[?#]|$)|^data:image\/svg\+xml/i.test(rawSrc);
  const isBroken = Boolean(activeImageTarget.dom.classList?.contains('image-missing'));
  const svgSourceBtn = bar.querySelector('[data-image-action="svg-source"]');
  if (svgSourceBtn) svgSourceBtn.hidden = !isSvgAsset || isBroken;
  const openWinBtn = bar.querySelector('[data-image-action="open-window"]');
  if (openWinBtn) openWinBtn.hidden = !desktop || isBroken;
  const revealBtn = bar.querySelector('[data-image-action="reveal-file"]');
  if (revealBtn) revealBtn.hidden = isNonLocal || isBroken;
  const rebindBtn = bar.querySelector('[data-image-action="rebind-file"]');
  if (rebindBtn) {
    rebindBtn.hidden = isNonLocal;
    rebindBtn.classList.toggle('broken-emphasis', isBroken);
    const labelSpan = rebindBtn.querySelector('span');
    if (labelSpan) labelSpan.textContent = isBroken ? '修复路径' : '更换';
  }
  const rect = activeImageTarget.dom.getBoundingClientRect();
  const paneRect = find('#rich-editor').getBoundingClientRect();
  if (rect.bottom < paneRect.top + 24 || rect.top > paneRect.bottom - 24) {
    bar.hidden = true;
    return;
  }
  bar.hidden = false;
  const barHeight = bar.offsetHeight || 36;
  const barWidth = bar.offsetWidth || 320;
  let top;
  if (rect.height < 64) {
    const aboveTop = rect.top - barHeight - 6;
    top = aboveTop >= paneRect.top + 6 ? aboveTop : Math.min(paneRect.bottom - barHeight - 6, rect.bottom + 6);
  } else {
    top = Math.max(paneRect.top + 8, rect.top + 10);
  }
  const left = Math.min(window.innerWidth - barWidth - 16, Math.max(16, rect.right - barWidth - 10));
  bar.style.top = `${Math.round(top)}px`;
  bar.style.left = `${Math.round(left)}px`;
}
function showImageTools(dom, getPos, getAttrs) {
  clearTimeout(imageToolsHideTimer);
  activeImageTarget = { dom, getPos, getAttrs };
  syncImageToolsState();
}
function selectImageTools(dom, getPos, getAttrs) {
  clearTimeout(imageToolsHideTimer);
  if (pinnedImageTarget?.dom && pinnedImageTarget.dom !== dom) {
    delete pinnedImageTarget.dom.dataset.imageSelected;
  }
  pinnedImageTarget = { dom, getPos, getAttrs };
  activeImageTarget = pinnedImageTarget;
  syncImageToolsState();
}
function deselectImageTools(dom) {
  if (pinnedImageTarget?.dom === dom) {
    delete dom.dataset.imageSelected;
    pinnedImageTarget = null;
    if (activeImageTarget?.dom === dom) hideImageTools(true);
  }
}
function scheduleHideImageTools(dom, event) {
  const bar = find('#image-tools');
  if (event?.relatedTarget && bar?.contains(event.relatedTarget)) return;
  if (pinnedImageTarget?.dom === dom && dom?.isConnected) return;
  clearTimeout(imageToolsHideTimer);
  imageToolsHideTimer = setTimeout(() => {
    if (pinnedImageTarget?.dom === dom && dom?.isConnected) return;
    if (activeImageTarget?.dom === dom) hideImageTools(false);
  }, 160);
}
async function openStandaloneImageWindow(path, alt) {
  if (!path) return;
  try {
    const gallery = collectDocumentGalleryImages().map(item => ({ path: item.src, alt: item.alt || '图片' }));
    let index = gallery.findIndex(item => item.path === path);
    if (index < 0) {
      gallery.push({ path, alt: alt || '图片' });
      index = gallery.length - 1;
    }
    const opened = await call('openImageWindow', { path, alt: alt || '图片', images: gallery, index });
    if (opened?.opened) {
      window.__lastOpenedImageWindow = opened;
      return;
    }
  } catch {}
  await openImagePreview(path, alt);
}
async function cutActiveImage(targetOverride = null) {
  const target = targetOverride || activeImageTarget || pinnedImageTarget;
  let pos = target?.getPos?.();
  let attrs = target?.getAttrs?.();
  let domImg = target?.dom;
  if (!Number.isInteger(pos) || !attrs?.src) {
    const sel = richEditor.getSelectedImageInfo();
    if (!sel) return false;
    pos = sel.pos;
    attrs = sel.attrs;
    domImg = sel.dom;
  }
  if (!attrs?.src || !Number.isInteger(pos)) return false;
  const md = `![${attrs.alt || '图片'}](${attrs.src}${attrs.title ? ` "${attrs.title}"` : ''})`;
  window.__lastCutImageMarkdown = md;
  try {
    await navigator.clipboard?.writeText?.(md);
  } catch {}
  // Best-effort hide tools first and delete the image node in a single undoable transaction
  hideImageTools(true);
  const removed = richEditor.deleteImageAt(pos);
  if (removed) {
    toast('已剪切图片（已复制 Markdown，可粘贴到新位置或 Ctrl+Z 撤销）');
  }
  return removed;
}
let activeLinkTarget = null;
let linkToolsHideTimer = null;
let linkToolsEditing = false;
function formatDisplayLinkUrl(rawHref) {
  const href = String(rawHref || '').trim();
  if (!href) return '';
  if (href.length <= 44) return href;
  return href.slice(0, 26) + '…' + href.slice(-14);
}
function hideLinkTools() {
  clearTimeout(linkToolsHideTimer);
  activeLinkTarget = null;
  linkToolsEditing = false;
  const bar = find('#link-tools');
  if (bar) {
    bar.hidden = true;
    const quickBar = find('#link-tools-bar');
    const editorForm = find('#link-tools-editor');
    if (quickBar) quickBar.hidden = false;
    if (editorForm) editorForm.hidden = true;
  }
}
function positionLinkTools() {
  const bar = find('#link-tools');
  if (!bar || !activeLinkTarget?.dom?.isConnected) { hideLinkTools(); return; }
  const rect = activeLinkTarget.dom.getBoundingClientRect();
  const paneRect = find('#rich-editor').getBoundingClientRect();
  if (rect.bottom < paneRect.top + 16 || rect.top > paneRect.bottom - 16) {
    bar.hidden = true;
    return;
  }
  bar.hidden = false;
  const barHeight = bar.offsetHeight || 34;
  const barWidth = bar.offsetWidth || 280;
  const aboveTop = rect.top - barHeight - 7;
  const top = aboveTop >= paneRect.top + 6
    ? aboveTop
    : Math.min(window.innerHeight - barHeight - 10, rect.bottom + 7);
  const left = Math.min(window.innerWidth - barWidth - 14, Math.max(14, rect.left));
  bar.style.top = `${Math.round(top)}px`;
  bar.style.left = `${Math.round(left)}px`;
}
function syncLinkToolsState() {
  const bar = find('#link-tools');
  if (!bar || !activeLinkTarget?.dom?.isConnected) { hideLinkTools(); return; }
  const span = activeLinkTarget.getSpan?.() || activeLinkTarget.cachedSpan || null;
  if (span) activeLinkTarget.cachedSpan = span;
  const href = span?.href || activeLinkTarget.dom.getAttribute('href') || '';
  const urlEl = find('#link-tools-url');
  if (urlEl) {
    urlEl.textContent = formatDisplayLinkUrl(href);
    urlEl.title = href;
  }
  const quickBar = find('#link-tools-bar');
  const editorForm = find('#link-tools-editor');
  if (quickBar) quickBar.hidden = linkToolsEditing;
  if (editorForm) editorForm.hidden = !linkToolsEditing;
  positionLinkTools();
}
function showLinkTools(dom, getSpan) {
  clearTimeout(linkToolsHideTimer);
  if (linkToolsEditing && activeLinkTarget?.dom === dom) return;
  if (activeLinkTarget?.dom !== dom) linkToolsEditing = false;
  activeLinkTarget = { dom, getSpan, cachedSpan: getSpan?.() || null };
  syncLinkToolsState();
}
function scheduleHideLinkTools(dom, event) {
  if (linkToolsEditing) return;
  const bar = find('#link-tools');
  if (event?.relatedTarget && bar?.contains(event.relatedTarget)) return;
  clearTimeout(linkToolsHideTimer);
  linkToolsHideTimer = setTimeout(() => {
    if (!linkToolsEditing && activeLinkTarget?.dom === dom) hideLinkTools();
  }, 180);
}
function enterLinkInlineEdit(targetSpan = null) {
  const span = targetSpan || activeLinkTarget?.getSpan?.() || activeLinkTarget?.cachedSpan || richEditor.findActiveLinkContext();
  if (!span) {
    toast('请先将光标置于链接内部或悬停在链接上', true);
    return false;
  }
  if (!activeLinkTarget?.dom?.isConnected) {
    const candidate = [...document.querySelectorAll('#rich-editor .ProseMirror a[href]')].find(a => {
      const s = richEditor.resolveAnchorLinkSpan(a);
      return s && s.from === span.from && s.to === span.to;
    });
    if (candidate) {
      activeLinkTarget = { dom: candidate, getSpan: () => richEditor.resolveAnchorLinkSpan(candidate), cachedSpan: span };
    }
  } else {
    activeLinkTarget.cachedSpan = span;
  }
  if (!activeLinkTarget?.dom?.isConnected) return false;
  linkToolsEditing = true;
  const textInput = find('#link-edit-text');
  const hrefInput = find('#link-edit-href');
  if (textInput) textInput.value = span.text || '';
  if (hrefInput) hrefInput.value = span.href || '';
  syncLinkToolsState();
  requestAnimationFrame(() => {
    hrefInput?.focus();
    hrefInput?.select();
  });
  return true;
}
async function copyImageBitmapToClipboard(srcUrl, domImg = null) {
  const resolvedUrl = assetUrl(srcUrl) || domImg?.currentSrc || domImg?.src || '';
  if (!resolvedUrl) throw new Error('图片尚未加载完成，无法复制原图。');
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.src = resolvedUrl;
  await img.decode();
  const w = Math.max(1, img.naturalWidth || domImg?.naturalWidth || 1);
  const h = Math.max(1, img.naturalHeight || domImg?.naturalHeight || 1);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, 0, 0, w, h);
  const pngBlob = await new Promise((resolve, reject) => {
    canvas.toBlob(b => (b ? resolve(b) : reject(new Error('无法编码 PNG 位图。'))), 'image/png');
  });
  window.__lastCopiedImageBitmap = { width: w, height: h, size: pngBlob.size, type: pngBlob.type, src: srcUrl };
  if (navigator.clipboard?.write && typeof ClipboardItem !== 'undefined') {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })]);
  }
  return window.__lastCopiedImageBitmap;
}
const richEditor = new RichEditor(find('#rich-editor'), { ...common, matches: matchesForRich, selectedMatchIndex, sourceText: () => documentSession.source,
  codeColors: () => paneCodeColors(settings.rightTheme, settings.codeColors),
  diagramTheme: () => themes[settings.rightTheme]?.family === 'dark' ? 'dark' : 'neutral',
  parsed: updateWordCount,
  navigate: reveal,
  diagram: (code, edit) => openDiagramPreview(code, edit).catch(showError),
  change: change => changeDocument(change, 'rich'), edit: openCodeDialog, asset: assetUrl,
  image: (path, alt) => openImagePreview(path, alt).catch(showError),
  imageOpenWindow: (path, alt) => openStandaloneImageWindow(path, alt).catch(showError),
  imageSource: (path, alt) => openImageSource(path, alt).catch(showError),
  imageSelect: (dom, getPos, getAttrs) => selectImageTools(dom, getPos, getAttrs),
  imageDeselect: dom => deselectImageTools(dom),
  imageHover: (dom, getPos, getAttrs) => showImageTools(dom, getPos, getAttrs),
  imageLeave: (dom, event) => scheduleHideImageTools(dom, event),
  imageDestroy: dom => { if (activeImageTarget?.dom === dom || pinnedImageTarget?.dom === dom) hideImageTools(true); },
  linkHover: (dom, getSpan) => showLinkTools(dom, getSpan),
  linkLeave: (dom, event) => scheduleHideLinkTools(dom, event),
  imageError: (path, image) => {
    if (desktop && image.isConnected && !/^(?:https?:|data:|\/\/)/i.test(path)) find('#image-access').hidden = false;
    if (activeImageTarget?.dom === image) syncImageToolsState();
  },
  imageLoaded: (_path, image) => {
    if (!find('#rich-editor .image-missing')) find('#image-access').hidden = true;
    if (activeImageTarget?.dom === image) syncImageToolsState();
  },
  documentStem: () => (documentInfo.name || 'snippet').replace(/\.(md|markdown|txt)$/i, '').trim() || 'snippet',
  codeCopy: (codeText, meta) => {
    window.__lastCopiedCode = codeText;
    if (meta?.cleanDiff) toast('已剥离删改标记并复制更新后代码');
    else if (meta?.cleanCommand) toast('已剥离终端提示符并复制纯命令');
    else if (meta?.numbered) toast('已带行号复制代码到剪贴板');
    else if (meta?.collapsible) toast('已复制为 <details> 折叠代码块到剪贴板');
    else if (meta?.blockquote) toast('已复制为 > 引用代码块到剪贴板');
    else toast('代码已复制到剪贴板');
  },
  codeExport: async (codeText, meta) => {
    try {
      const filename = meta?.filename || 'snippet.txt';
      const result = await call('saveSnippet', { text: codeText, filename });
      if (result) {
        window.__lastExportedSnippet = result;
        toast(`已导出代码文件：${result.name || filename}`);
      }
    } catch (error) {
      showError(error);
    }
  },
  codeTransformNotice: (message, isError = false) => {
    toast(message, isError);
  },
  copyLatex: async tex => {
    const clean = String(tex ?? '');
    window.__lastCopiedLatex = clean;
    try { await navigator.clipboard.writeText(clean); } catch {}
    toast('已复制 LaTeX 公式源码');
  },
  copyEquationRef: async (refText, tag) => {
    const clean = String(refText ?? '');
    window.__lastCopiedEquationRef = clean;
    try { await navigator.clipboard.writeText(clean); } catch {}
    toast(`已复制公式引用 ${clean}`);
  },
  copyGraphic: (kind, sourceValue) => copyRenderedGraphicAsPng(kind, sourceValue).catch(showError),
  taskListAction: ({ action: taskAct, count, result }) => {
    if (taskAct === 'sort') toast(`已将 ${count} 项已完成任务沉底排至末尾（Ctrl+Z 可撤销）`);
    else if (taskAct === 'prune') toast(`已清理 ${count} 项已完成任务（Ctrl+Z 可撤销）`);
    else if (taskAct === 'toggle-all' && result) {
      toast(result.checked
        ? `已勾选全部任务（共更新 ${result.count} 项，Ctrl+Z 可撤销）`
        : `已重置全部任务为未完成（共更新 ${result.count} 项，Ctrl+Z 可撤销）`);
    } else if (taskAct === 'due-today' && result) {
      toast(result.action === 'removed' ? '已移除任务今日截止标记（Ctrl+Z 可撤销）' : `已标记今日截止 📅 ${result.date}（Ctrl+Z 可撤销）`);
    } else if (taskAct === 'filter-pending' && result) {
      toast(result.pendingOnly
        ? `已开启「仅看未完成」只读视图（暂时隐藏 ${result.completed} 项已完成任务，不改动原文）`
        : `已恢复显示本列表全部 ${result.total} 项任务`);
    } else if (taskAct === 'copy-tasks' && result) {
      if (result.count > 0) {
        const kindLabel = result.mode === 'completed' ? '已完成' : '未完成';
        toast(`已复制 ${result.count} 项${kindLabel}任务为 Markdown 清单`);
      } else {
        const kindLabel = result.mode === 'completed' ? '已完成' : '未完成';
        toast(`当前任务列表没有${kindLabel}任务`, true);
      }
    }
  },
  calloutAction: ({ action: calloutAct, result }) => {
    if (calloutAct === 'default-fold' && result) {
      const modeText = result.foldSign === '+'
        ? `默认展开 ([!${result.badge}]+)`
        : result.foldSign === '-'
          ? `默认收起 ([!${result.badge}]-)`
          : `标准常驻 ([!${result.badge}])`;
      toast(`提示块折叠状态已切换为：${modeText}（可 Ctrl+Z 撤销）`);
    } else if (calloutAct === 'rename-title' && result?.changed) {
      toast(result.customTitle
        ? `已更新提示块标题为「${result.title}」（可 Ctrl+Z 撤销）`
        : `已恢复提示块默认标题「${result.title}」（可 Ctrl+Z 撤销）`);
    }
  },
  link: url => { if (/^https?:\/\//i.test(url)) call('external', { url }).catch(showError); },
});
scrollSync = new ScrollSynchronizer({ source: sourceEditor, rich: richEditor, enabled: () => settings.syncScroll && settings.source && settings.rich, visible: pane => pane === 'source' ? settings.source : settings.rich });
readingTracker = new ReadingPositionTracker({
  current: () => ({ id: recoveryDocumentId, path: documentInfo.path, readingPosition: documentInfo.readingPosition }),
  read: id => desktop ? call('readReadingPosition', { documentId: id }) : Promise.resolve(null),
  write: (id, position) => desktop ? call('saveReadingPosition', { documentId: id, position }) : Promise.resolve(),
  capture: captureReadingPosition,
  available: point => { find('#reading-return-button').disabled = !point; find('#reading-return-button').title = point ? '回到上次阅读位置' : '暂无阅读记录'; },
  onError: () => toast('阅读位置记录暂不可用，文档保存不受影响。', true),
});
function bindReadingIntent(element) {
  if (!element || element._readingIntentBound) return;
  element._readingIntentBound = true;
  for (const type of ['wheel', 'pointerdown', 'touchstart', 'keydown']) element.addEventListener(type, () => {
    readingRestoreRequest++; readingTracker.suspended = false; readingTracker.intent();
  }, { passive: true });
}
bindReadingIntent(richEditor.container);
if (sourceEditor.ready) bindReadingIntent(sourceEditor.view.scrollDOM);
else sourceEditor.onMount(editor => bindReadingIntent(editor.view.scrollDOM));
function captureReadingPosition() {
  const pane = settings.rich ? 'rich' : settings.source ? 'source' : null;
  if (!pane || !documentInfo.path) return null;
  const anchor = scrollSync.capture(pane);
  if (!anchor) return null;
  const position = anchor.edge === 'end' ? documentSession.source.length : anchor.edge === 'start' ? 0 : anchor.text ?? anchor.from ?? 0;
  const headings = outlineOf(richEditor.parsed);
  const heading = headings.findLast(item => item.from <= position);
  const occurrence = heading ? headings.filter(item => item.from < heading.from && item.text === heading.text && item.level === heading.level).length : 0;
  return { Hash: dirty() ? null : documentInfo.hash, SourcePosition: position, Heading: heading?.text.slice(0, 512) || '', HeadingLevel: heading?.level || 0, HeadingOccurrence: occurrence, BlockProgress: anchor.progress || 0, HasTextAnchor: Number.isInteger(anchor.text), TextProgress: anchor.lineProgress || 0, ActivePane: pane, FallbackScrollTop: scrollSync.container(pane).scrollTop };
}
async function moveToReadingPosition(point) {
  const request = ++readingRestoreRequest; const id = recoveryDocumentId;
  readingTracker.suspend(); scrollSync.reset();
  try {
    await document.fonts.ready;
    if (request !== readingRestoreRequest || id !== recoveryDocumentId) return;
    richEditor.flush();
    const anchor = resolveReadingPosition(point, { hash: dirty() ? null : documentInfo.hash, sourceLength: documentSession.source.length, headings: outlineOf(richEditor.parsed), ranges: richEditor.parsed.ranges });
    const range = !anchor.edge && findLastRangeBySourcePos(richEditor.parsed.ranges, anchor.from);
    if (range) richEditor.tables.ensure(range.position + 1);
    for (let frame = 0; frame < 8; frame++) {
      if (request !== readingRestoreRequest || id !== recoveryDocumentId) return;
      scrollSync.reset();
      scrollSync.apply('source', anchor); scrollSync.apply('rich', anchor);
      await new Promise(resolve => requestAnimationFrame(resolve));
    }
    scheduleOutlineFollow();
  } finally { if (request === readingRestoreRequest) readingTracker.suspended = false; }
}
async function initializeReadingPosition(restore = true) {
  const id = recoveryDocumentId;
  const first = await readingTracker.open();
  if (id === recoveryDocumentId && first && restore && settings.restoreReadingPosition && !dirty() && readingTracker.previous) await moveToReadingPosition(readingTracker.previous);
}
const navigationResizeObserver = new ResizeObserver(scheduleOutlineFollow);
navigationResizeObserver.observe(richEditor.view.dom);
navigationResizeObserver.observe(richEditor.container);
richEditor.container.addEventListener('contentvisibilityautostatechange', scheduleOutlineFollow, true);

const speechControllerOptions = {
  getVoice: () => normalizeSpeechVoice(settings.speechVoice),
  getRate: () => normalizeSpeechRate(settings.speechRate),
  getPitch: () => normalizeSpeechPitch(settings.speechPitch),
  getStopMode: () => settings.speechStopMode || 'continuous',
  getSkipCode: () => settings.speechSkipCode !== false,
  getCustomConfig: () => ({
    provider: settings.speechProvider || 'edge',
    endpoint: settings.speechEndpoint || '',
    model: settings.speechModel || 'tts-1',
    customVoice: settings.speechCustomVoice || 'alloy',
    apiKey: settings.speechApiKey || '',
  }),
  canUseNeural: () => desktop || typeof window.__inkletSynthesizeSpeech === 'function',
  synthesize: args => typeof window.__inkletSynthesizeSpeech === 'function' ? window.__inkletSynthesizeSpeech(args) : call('synthesizeSpeech', args),
  highlightBlock: pos => richEditor.setSpeakingPosition(pos),
  scrollIntoView: element => {
    const pane = richEditor.container;
    const bounds = element.getBoundingClientRect();
    const view = pane.getBoundingClientRect();
    if (bounds.top < view.top + 28 || bounds.bottom > view.bottom - 28) {
      pane.scrollTop += bounds.top - view.top - pane.clientHeight * 0.25;
    }
  },
  onEmpty: () => toast('当前文档暂无可朗读的正文内容。', true),
  onChapterStop: () => toast('本章已朗读完毕'),
  onTimerStop: minutes => toast(`已达到 ${minutes} 分钟定时，朗读已停止`),
  onState: state => {
    find('#speech-panel').hidden = !state.active;
    for (const btn of document.querySelectorAll('[data-action="read-aloud"]')) {
      btn.classList.toggle('active', state.active);
      btn.setAttribute('aria-pressed', String(state.active));
    }
    if (!state.active) return;
    const stepText = state.total > 0 ? ` ${state.index + 1} / ${state.total}` : '';
    find('#speech-status').textContent = state.loading
      ? `正在合成${stepText}...`
      : state.paused
        ? `已暂停${stepText}`
        : `${state.usingFallback ? '系统朗读' : '书籍朗读'}${stepText}`;
    find('#speech-preview').textContent = state.segment?.preview || '';
    const toggleBtn = find('#speech-toggle-button');
    if (toggleBtn) {
      const label = state.paused ? '继续朗读' : '暂停朗读';
      toggleBtn.title = label;
      toggleBtn.setAttribute('aria-label', label);
      toggleBtn.innerHTML = icon(state.paused ? 'play' : 'pause');
      createIcons({ icons: iconSet, attrs: { 'stroke-width': 1.7 } });
    }
    find('[data-action="speech-prev"]').disabled = state.index <= 0;
    find('[data-action="speech-next"]').disabled = state.index >= state.total - 1;
  },
};

let realSpeechController = null;
let speechControllerPromise = null;
async function ensureSpeechController() {
  if (realSpeechController) return realSpeechController;
  if (!speechControllerPromise) {
    speechControllerPromise = import('./speech-reader.js').then(({ SpeechController }) => {
      realSpeechController = new SpeechController(speechControllerOptions);
      return realSpeechController;
    }).catch(err => {
      speechControllerPromise = null;
      throw err;
    });
  }
  return speechControllerPromise;
}

const speechController = {
  get active() { return Boolean(realSpeechController?.active); },
  stop() { realSpeechController?.stop(); },
  updateVoiceOrRate(restartCurrent) { realSpeechController?.updateVoiceOrRate(restartCurrent); },
  configureStopTimer() { realSpeechController?.configureStopTimer(); },
  previewVoice() { ensureSpeechController().then(ctrl => ctrl.previewVoice()).catch(showError); },
  toggle() { ensureSpeechController().then(ctrl => ctrl.toggle()).catch(showError); },
  step(delta, manual) { ensureSpeechController().then(ctrl => ctrl.step(delta, manual)).catch(showError); },
  speakSelection(text, pos) { ensureSpeechController().then(ctrl => ctrl.speakSelection(text, pos)).catch(showError); },
  start(parsed, startOffset) { ensureSpeechController().then(ctrl => ctrl.start(parsed, startOffset)).catch(showError); },
};

function toggleReadAloud() {
  if (speechController.active) {
    speechController.stop();
    return;
  }
  richEditor.flush();
  if (hasSelectedText() && selection.to > selection.from) {
    const selectedText = documentSession.source.slice(selection.from, selection.to);
    const range = findLastRangeBySourcePos(richEditor.parsed?.ranges, selection.from);
    find('#selection-tools').hidden = true;
    speechController.speakSelection(selectedText, range ? range.position : null);
    return;
  }
  const startOffset = selection.from > 0 ? selection.from : 0;
  speechController.start(richEditor.parsed, startOffset);
}

function speakSelectedRange() {
  if (!hasSelectedText() || selection.to <= selection.from) {
    toggleReadAloud();
    return;
  }
  richEditor.flush();
  const selectedText = documentSession.source.slice(selection.from, selection.to);
  const range = findLastRangeBySourcePos(richEditor.parsed?.ranges, selection.from);
  find('#selection-tools').hidden = true;
  speechController.speakSelection(selectedText, range ? range.position : null);
}

function createRecoveryWriter() { return new RecoveryWriter({
  snapshot: () => !incomingTransfer && (!detaching || detaching.preparing) && dirty() ? { documentId: recoveryDocumentId, revision: documentSession.revision, text: documentSession.source, name: documentInfo.name, path: documentInfo.path, hash: documentInfo.hash, annotations: annotationPayload() } : null,
  write: call,
  onState: state => { recoveryState = state; updateStatus(); },
  onError: () => toast('恢复副本写入失败，请立即另存文档。', true),
}); }
if (desktop) recoveryWriter = createRecoveryWriter();

const workspaceCloseDialog = document.createElement('dialog');
workspaceCloseDialog.id = 'workspace-close-dialog';
workspaceCloseDialog.setAttribute('aria-labelledby', 'workspace-close-title');
workspaceCloseDialog.innerHTML = `<div class="dialog-heading"><h2 id="workspace-close-title">关闭前处理未保存文件</h2>${button('x', '取消关闭', 'cancel-workspace-close')}</div><div id="workspace-close-list"></div><div class="dialog-footer workspace-close-actions"><button type="button" class="primary-command" data-close-choice="save">全部保存</button><button type="button" class="small-command" data-close-choice="selected">按所选处理</button><button type="button" class="small-command" data-close-choice="discard">全部放弃</button><button type="button" class="small-command" data-close-choice="cancel">取消</button></div>`;
document.querySelector('#app').append(workspaceCloseDialog);
createIcons({ icons: iconSet });

function captureDocumentState() {
  const entry = workspace.active;
  if (!entry?.state) return;
  entry.state.session = documentSession;
  entry.state.info = { ...documentInfo };
  entry.state.savedRevision = savedRevision;
  entry.state.selection = { ...selection };
  entry.state.view = { sourceTop: sourceEditor.view.scrollDOM.scrollTop, richTop: find('#rich-editor').scrollTop, activePane };
  entry.state.jumpHistory = { back: [...jumpHistoryBack], forward: [...jumpHistoryForward] };
  entry.state.search = { query: find('#search-input').value, replacement: find('#replace-input')?.value || '' };
  entry.dirty = dirty();
  entry.info = { ...entry.info, ...documentInfo };
  if (entry.dirty || documentInfo.path) entry.placeholder = false;
}

function workspaceEntries() { return [...workspace.entries.values()].filter(entry => !entry.placeholder); }

const collapsedWorkspaceFolders = new Set();

function extractWorkspaceFolder(entry) {
  const rawPath = entry.info?.path || '';
  if (!rawPath) return null;
  const normalized = String(rawPath).replace(/\\/g, '/');
  const lastSlash = normalized.lastIndexOf('/');
  if (lastSlash <= 0) return null;
  const dirPath = normalized.slice(0, lastSlash);
  const parts = dirPath.split('/').filter(Boolean);
  const label = parts.length >= 2 ? `${parts[parts.length - 2]}/${parts[parts.length - 1]}` : (parts[0] || dirPath);
  return { dirPath, label };
}

function buildWorkspaceFileRow(entry) {
  const row = document.createElement('div'); row.className = 'workspace-file'; row.dataset.documentId = entry.id; row.setAttribute('role', 'listitem');
  row.classList.toggle('active', entry.id === recoveryDocumentId);
  const open = document.createElement('button'); open.type = 'button'; open.className = 'workspace-file-open'; open.title = entry.info.path || entry.info.name;
  open.dataset.documentOpen = entry.id;
  if (entry.id === recoveryDocumentId) open.setAttribute('aria-current', 'page');
  const image = document.createElement('span'); image.innerHTML = icon('file-text');
  const label = document.createElement('span'); label.className = 'workspace-file-name'; label.textContent = entry.info.name;
  const indicator = document.createElement('span'); indicator.className = 'workspace-dirty'; indicator.hidden = !(entry.state ? entry.state.savedRevision !== entry.state.session.revision : entry.dirty); indicator.title = '未保存'; indicator.setAttribute('aria-label', '未保存');
  if (entry.changedExternally) row.classList.add('external-pending');
  open.append(image, label, indicator);
  const close = document.createElement('button'); close.type = 'button'; close.className = 'icon-button workspace-file-close'; close.dataset.documentClose = entry.id; close.title = '关闭 ' + entry.info.name; close.setAttribute('aria-label', close.title); close.innerHTML = icon('x');
  row.append(open, close);
  return row;
}

function renderWorkspace() {
  workspaceRenderedActiveId = recoveryDocumentId;
  const entries = workspaceEntries();
  const signature = entries.map(entry => [entry.id, entry.info.name, entry.info.path, entry.id === recoveryDocumentId, entry.state ? entry.state.savedRevision !== entry.state.session.revision : entry.dirty, entry.changedExternally].join('|')).join('\n') + '||' + [...collapsedWorkspaceFolders].join(',');
  find('#workspace-count').textContent = entries.length;
  if (signature === workspaceListSignature && find('#workspace-files').childElementCount) return;
  workspaceListSignature = signature;

  const tabBar = find('#workspace-tab-bar');
  if (tabBar) {
    tabBar.replaceChildren();
    for (const entry of entries) {
      const isActive = entry.id === recoveryDocumentId;
      const isDirty = entry.state ? entry.state.savedRevision !== entry.state.session.revision : !!entry.dirty;
      const tab = document.createElement('div');
      tab.className = 'workspace-doc-tab' + (isActive ? ' active' : '');
      tab.dataset.tabDocumentId = entry.id;
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-selected', String(isActive));
      const openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'workspace-doc-tab-open';
      openBtn.dataset.tabOpen = entry.id;
      openBtn.title = entry.info.path || entry.info.name;
      const labelSpan = document.createElement('span');
      labelSpan.className = 'workspace-doc-tab-name';
      labelSpan.textContent = entry.info.name;
      const dirtyDot = document.createElement('span');
      dirtyDot.className = 'workspace-doc-tab-dirty';
      dirtyDot.hidden = !isDirty;
      dirtyDot.title = '未保存';
      openBtn.append(labelSpan, dirtyDot);
      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'workspace-doc-tab-close';
      closeBtn.dataset.tabClose = entry.id;
      closeBtn.title = '关闭标签 ' + entry.info.name;
      closeBtn.setAttribute('aria-label', closeBtn.title);
      closeBtn.innerHTML = icon('x');
      tab.append(openBtn, closeBtn);
      tabBar.append(tab);
    }
    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'workspace-doc-tab-add';
    addBtn.dataset.action = 'new';
    addBtn.title = '新建文档标签';
    addBtn.setAttribute('aria-label', '新建文档标签');
    addBtn.innerHTML = icon('plus');
    tabBar.append(addBtn);
  }

  const list = find('#workspace-files'); list.replaceChildren();
  const folderGroups = new Map();
  const rootItems = [];
  for (const entry of entries) {
    const folder = extractWorkspaceFolder(entry);
    if (folder) {
      if (!folderGroups.has(folder.dirPath)) {
        folderGroups.set(folder.dirPath, { ...folder, entries: [] });
      }
      folderGroups.get(folder.dirPath).entries.push(entry);
    } else {
      rootItems.push(entry);
    }
  }
  for (const group of folderGroups.values()) {
    const isCollapsed = collapsedWorkspaceFolders.has(group.dirPath);
    const groupEl = document.createElement('div');
    groupEl.className = 'workspace-folder-group';
    groupEl.dataset.folderPath = group.dirPath;
    const headerBtn = document.createElement('button');
    headerBtn.type = 'button';
    headerBtn.className = 'workspace-folder-header';
    headerBtn.dataset.folderToggle = group.dirPath;
    headerBtn.title = group.dirPath;
    headerBtn.setAttribute('aria-expanded', String(!isCollapsed));
    headerBtn.innerHTML = `<span class="workspace-folder-caret">${icon('chevron-down')}</span><span class="workspace-folder-icon">${icon('folder-open')}</span><span class="workspace-folder-name">${group.label}</span><span class="workspace-folder-badge">${group.entries.length}</span>`;
    const childrenBox = document.createElement('div');
    childrenBox.className = 'workspace-folder-children';
    childrenBox.hidden = isCollapsed;
    for (const entry of group.entries) {
      childrenBox.append(buildWorkspaceFileRow(entry));
    }
    groupEl.append(headerBtn, childrenBox);
    list.append(groupEl);
  }
  for (const entry of rootItems) {
    list.append(buildWorkspaceFileRow(entry));
  }
  if (!entries.length) { const empty = document.createElement('p'); empty.className = 'workspace-empty'; empty.textContent = '暂无打开文件'; list.append(empty); }
  if (find('#workspace-search-input')?.value?.trim()) scheduleWorkspaceSearch();
  createIcons({ icons: iconSet });
}

let workspaceSearchTimer = null;
let workspaceSearchRequestId = 0;
const workspaceTextCache = new Map();

async function resolveWorkspaceEntryText(entry) {
  if (!entry) return '';
  if (entry.id === recoveryDocumentId) return documentSession.source;
  if (entry.state?.session) return entry.state.session.source;
  const cached = workspaceTextCache.get(entry.id);
  if (cached && cached.used === entry.used && cached.path === entry.info?.path) return cached.text;
  try {
    if (entry.stored) {
      const saved = await call('readSession', { documentId: entry.id });
      const text = typeof saved?.session?.source === 'string' ? saved.session.source : '';
      workspaceTextCache.set(entry.id, { used: entry.used, path: entry.info?.path, text });
      return text;
    }
    const loaded = await call('loadDocument', { documentId: entry.id });
    const text = typeof loaded?.text === 'string' ? loaded.text : '';
    workspaceTextCache.set(entry.id, { used: entry.used, path: entry.info?.path, text });
    return text;
  } catch {
    return '';
  }
}

async function runWorkspaceSearchNow() {
  const input = find('#workspace-search-input');
  const resultsEl = find('#workspace-search-results');
  const statusEl = find('#workspace-search-status');
  const filesEl = find('#workspace-files');
  if (!input || !resultsEl || !statusEl || !filesEl) return;
  const query = input.value;
  if (!query.trim()) {
    resultsEl.hidden = true;
    resultsEl.replaceChildren();
    statusEl.hidden = true;
    statusEl.textContent = '';
    filesEl.hidden = false;
    input.classList.remove('search-input-invalid');
    return;
  }
  const reqId = ++workspaceSearchRequestId;
  const sensitive = find('#workspace-case-toggle')?.getAttribute('aria-pressed') === 'true';
  const regex = find('#workspace-regex-toggle')?.getAttribute('aria-pressed') === 'true';
  const entries = workspaceEntries();
  const docs = [];
  for (const entry of entries) {
    const text = await resolveWorkspaceEntryText(entry);
    if (reqId !== workspaceSearchRequestId) return;
    docs.push({ id: entry.id, name: entry.info.name, path: entry.info.path, text });
  }
  const searchRes = searchWorkspaceDocuments(docs, query, { sensitive, regex, perDocLimit: 40 });
  if (reqId !== workspaceSearchRequestId) return;
  resultsEl.replaceChildren();
  filesEl.hidden = true;
  resultsEl.hidden = false;
  statusEl.hidden = false;

  if (searchRes.error) {
    input.classList.add('search-input-invalid');
    statusEl.textContent = '正则表达式无效';
    return;
  }
  input.classList.remove('search-input-invalid');
  statusEl.textContent = searchRes.totalMatches > 0
    ? `${searchRes.groups.length} 个文档 · 共 ${searchRes.totalMatches} 处匹配`
    : '未找到匹配内容';

  if (!searchRes.groups.length) {
    const empty = document.createElement('p');
    empty.className = 'workspace-empty';
    empty.textContent = '已打开的文档中无匹配项';
    resultsEl.append(empty);
    return;
  }

  for (const group of searchRes.groups) {
    const groupBox = document.createElement('div');
    groupBox.className = 'workspace-hit-group';
    groupBox.dataset.hitDocId = group.id;
    const header = document.createElement('div');
    header.className = 'workspace-hit-header';
    const docName = document.createElement('span');
    docName.className = 'workspace-hit-docname';
    docName.textContent = group.name;
    const badge = document.createElement('span');
    badge.className = 'workspace-folder-badge';
    badge.textContent = String(group.count);
    header.append(docName, badge);
    groupBox.append(header);

    for (const hit of group.hits) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'workspace-hit-item';
      btn.dataset.workspaceHitDoc = group.id;
      btn.dataset.workspaceHitFrom = String(hit.from);
      btn.dataset.workspaceHitTo = String(hit.to);
      const lineBadge = document.createElement('span');
      lineBadge.className = 'workspace-hit-line';
      lineBadge.textContent = `L${hit.lineNumber}`;
      const snippet = document.createElement('span');
      snippet.className = 'workspace-hit-snippet';
      const pre = document.createElement('span');
      pre.textContent = hit.prefix;
      const mark = document.createElement('mark');
      mark.textContent = hit.highlight;
      const suf = document.createElement('span');
      suf.textContent = hit.suffix;
      snippet.append(pre, mark, suf);
      btn.append(lineBadge, snippet);
      groupBox.append(btn);
    }
    resultsEl.append(groupBox);
  }
}

function scheduleWorkspaceSearch() {
  clearTimeout(workspaceSearchTimer);
  const query = find('#workspace-search-input')?.value || '';
  if (!query.trim()) {
    runWorkspaceSearchNow();
    return;
  }
  workspaceSearchTimer = setTimeout(() => {
    workspaceSearchTimer = null;
    runWorkspaceSearchNow();
  }, 60);
}

let mindmapZoom = 1;
let mindmapNaturalSize = { width: 720, height: 360 };

function applyMindmapZoom() {
  const svg = find('#mindmap-svg');
  const label = find('#mindmap-zoom-label');
  if (label) label.textContent = `${Math.round(mindmapZoom * 100)}%`;
  if (svg) {
    svg.style.width = `${Math.round(mindmapNaturalSize.width * mindmapZoom)}px`;
    svg.style.height = `${Math.round(mindmapNaturalSize.height * mindmapZoom)}px`;
  }
}

function escapeMindmapXml(str) {
  return String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function renderOutlineMindmap() {
  const headings = outlineOf(richEditor.parsed);
  const rootTitle = (documentInfo.name || '当前文档').replace(/\.md$/i, '') || '当前文档';
  const root = { level: 0, text: rootTitle, index: -1, children: [] };
  const stack = [root];
  headings.forEach((h, idx) => {
    const node = { level: Math.max(1, Math.min(4, h.level || 1)), text: (h.text || '未命名章节').trim(), index: idx, from: h.from, children: [] };
    while (stack.length > 1 && stack[stack.length - 1].level >= node.level) stack.pop();
    stack[stack.length - 1].children.push(node);
    stack.push(node);
  });

  let leafCount = 0;
  let maxDepth = 0;
  const colStep = 248;
  const rowStep = 56;
  const boxW = 196;
  const boxH = 38;
  const allNodes = [];
  const allEdges = [];

  const layoutTree = (node, depth) => {
    maxDepth = Math.max(maxDepth, depth);
    node.depth = depth;
    node.x = 32 + depth * colStep;
    if (!node.children.length) {
      node.y = 32 + leafCount * rowStep;
      leafCount++;
    } else {
      for (const child of node.children) layoutTree(child, depth + 1);
      node.y = Math.round((node.children[0].y + node.children[node.children.length - 1].y) / 2);
      for (const child of node.children) allEdges.push({ from: node, to: child });
    }
    allNodes.push(node);
  };
  layoutTree(root, 0);

  const svgW = Math.max(680, (maxDepth + 1) * colStep + 48);
  const svgH = Math.max(280, Math.max(1, leafCount) * rowStep + 48);
  mindmapNaturalSize = { width: svgW, height: svgH };
  find('#mindmap-stats').textContent = `${headings.length} 个章节节点`;

  const edgePaths = allEdges.map(({ from, to }) => {
    const x1 = from.x + boxW;
    const y1 = from.y + boxH / 2;
    const x2 = to.x;
    const y2 = to.y + boxH / 2;
    const cx = Math.round((x1 + x2) / 2);
    return `<path class="mindmap-edge" d="M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}" />`;
  }).join('');

  const nodeGroups = allNodes.map(n => {
    const badgeLabel = n.level === 0 ? 'DOC' : `H${n.level}`;
    const maxChars = 11;
    const displayLabel = n.text.length > maxChars ? n.text.slice(0, maxChars) + '…' : n.text;
    const idxAttr = n.index >= 0 ? `data-mindmap-heading-index="${n.index}"` : `data-mindmap-root="true"`;
    return `<g class="mindmap-node" ${idxAttr} data-mindmap-level="${n.level}" transform="translate(${n.x},${n.y})" role="treeitem" tabindex="0" aria-label="${escapeMindmapXml(n.text)}"><title>${escapeMindmapXml(n.text)}</title><rect class="mindmap-node-box" width="${boxW}" height="${boxH}" rx="9" /><rect class="mindmap-node-badge" x="7" y="7" width="32" height="24" rx="5" /><text class="mindmap-node-badge-text" x="23" y="23" text-anchor="middle">${badgeLabel}</text><text class="mindmap-node-label" x="47" y="24">${escapeMindmapXml(displayLabel)}</text></g>`;
  }).join('');

  const stage = find('#mindmap-stage');
  stage.innerHTML = `<svg id="mindmap-svg" class="mindmap-svg" viewBox="0 0 ${svgW} ${svgH}" width="${svgW}" height="${svgH}" role="tree" aria-label="章节思维导图"><g class="mindmap-edges">${edgePaths}</g><g class="mindmap-nodes">${nodeGroups}</g></svg>`;
  applyMindmapZoom();
}

function openOutlineMindmap() {
  mindmapZoom = 1;
  renderOutlineMindmap();
  const dialog = find('#mindmap-dialog');
  if (!dialog.open) dialog.showModal();
}

let shareCardMarkdown = '';
let shareCardIsFullDocument = false;
let shareCardTheme = 'jade';
let shareCardRenderId = 0;
let shareCardRenderedHtml = '';

async function buildAstRichHtml(markdownInput, theme = 'jade') {
  const raw = String(markdownInput ?? documentSession.source ?? '').trim();
  const { renderRichFragmentHtml } = await loadRichShare();
  return renderRichFragmentHtml(raw, {
    theme,
    codeColors: settings.codeColors || {},
    readAsset: path => call('readAsset', { path }),
    resolveUrl: path => assetUrl(path, documentInfo.path),
  });
}

async function copyMarkdownAsRichText(markdownInput) {
  const raw = String(markdownInput || documentSession.source || '').trim();
  const html = await buildAstRichHtml(raw, 'jade');
  window.__lastCopiedRichHtml = html;
  window.__lastCopiedPlainText = raw;
  try {
    if (navigator.clipboard?.write && typeof ClipboardItem !== 'undefined') {
      await navigator.clipboard.write([
        new ClipboardItem({
          'text/html': new Blob([html], { type: 'text/html' }),
          'text/plain': new Blob([raw], { type: 'text/plain' }),
        }),
      ]);
    } else {
      await navigator.clipboard?.writeText?.(raw);
    }
  } catch {
    try { await navigator.clipboard?.writeText?.(raw); } catch {}
  }
  toast('已复制为带内联样式的富文本');
  return html;
}

async function renderShareCardPreview() {
  const reqId = ++shareCardRenderId;
  const sheet = find('#share-card-sheet');
  sheet.dataset.cardTheme = shareCardTheme;
  for (const btn of document.querySelectorAll('[data-card-theme-option]')) {
    const active = btn.dataset.cardThemeOption === shareCardTheme;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
  }
  const title = (documentInfo.name || '未命名手稿').replace(/\.md$/i, '');
  find('#share-card-doc-title').textContent = title;
  const now = new Date();
  find('#share-card-date').textContent = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const stats = wordStatistics(parseDocument(String(shareCardMarkdown || '')).doc);
  find('#share-card-wordcount').textContent = `${shareCardIsFullDocument ? '全文长图' : '精选摘录'} · ${stats.total} 字`;
  const renderedHtml = await buildAstRichHtml(shareCardMarkdown, shareCardTheme);
  if (reqId !== shareCardRenderId) return;
  shareCardRenderedHtml = renderedHtml;
  find('#share-card-body').innerHTML = renderedHtml;
}

async function openShareCardDialog(markdownInput) {
  const selectedMd = String(markdownInput || '').trim();
  shareCardIsFullDocument = !selectedMd;
  shareCardMarkdown = selectedMd || documentSession.source.trim();
  const exportDialog = find('#export-dialog');
  if (exportDialog?.open) exportDialog.close();
  const dialog = find('#share-card-dialog');
  if (!dialog.open) dialog.showModal();
  await renderShareCardPreview();
}

async function exportShareCardPng() {
  const downloadBtn = find('[data-action="share-card-download"]');
  if (downloadBtn) downloadBtn.disabled = true;
  try {
    if (!shareCardRenderedHtml) {
      await renderShareCardPreview();
    }
    const title = (documentInfo.name || '未命名手稿').replace(/\.md$/i, '');
    const dateText = find('#share-card-date')?.textContent || '';
    const wordCountText = find('#share-card-wordcount')?.textContent || '';
    const { rasterizeShareCardToPng } = await loadRichShare();
    const result = await rasterizeShareCardToPng({
      sheetElement: find('#share-card-sheet'),
      theme: shareCardTheme,
      title,
      dateText,
      wordCountText,
      bodyHtml: shareCardRenderedHtml,
      scale: 2,
    });
    const dataUrl = result.dataUrl;
    window.__lastExportedCardDataUrl = dataUrl;
    window.__lastExportedCardSize = { width: result.width, height: result.height };
    const link = document.createElement('a');
    link.href = dataUrl;
    link.download = `${(documentInfo.name || '手稿').replace(/\.md$/i, '')}-分享卡片.png`;
    link.click();
    toast('已导出高清 PNG 分享卡片');
  } finally {
    if (downloadBtn) downloadBtn.disabled = false;
  }
}

// --- P1-1: Native & Mock Folder Explorer Tree + Context Menu ---
let mountedFolderState = {
  rootPath: null,
  rootName: '',
  sectionCollapsed: false,
  expandedDirs: new Set(),
  cache: new Map(),
};
let folderContextMenuTarget = null;

function normalizePathKey(p) {
  return String(p || '').replaceAll('\\', '/').replace(/\/+/g, '/').replace(/\/$/, '').toLowerCase();
}

function hydrateMountedFolder(listing) {
  if (!listing || !listing.rootPath) return;
  mountedFolderState.rootPath = listing.rootPath;
  mountedFolderState.rootName = listing.rootName || listing.rootPath.split(/[\\/]/).filter(Boolean).pop() || listing.rootPath;
  mountedFolderState.expandedDirs.clear();
  mountedFolderState.cache.clear();
  mountedFolderState.expandedDirs.add(normalizePathKey(listing.rootPath));
  mountedFolderState.cache.set(normalizePathKey(listing.path || listing.rootPath), listing.entries || []);
  renderMountedFolderTree();
}

async function openMountedFolder(explicitPath = '') {
  const args = explicitPath ? { path: explicitPath } : {};
  const listing = await call('openFolder', args);
  if (!listing) return;
  hydrateMountedFolder(listing);
  setNavigationTab('workspace');
  if (!settings.sidebar) { settings.sidebar = true; applySettings(); }
  toast(`已打开文件夹：${mountedFolderState.rootName}`);
}

async function closeMountedFolder() {
  await call('closeFolder').catch(() => {});
  mountedFolderState.rootPath = null;
  mountedFolderState.rootName = '';
  mountedFolderState.expandedDirs.clear();
  mountedFolderState.cache.clear();
  closeFolderContextMenu();
  renderMountedFolderTree();
}

async function refreshFolderDirectory(dirPath = mountedFolderState.rootPath) {
  if (!mountedFolderState.rootPath || !dirPath) return;
  const listing = await call('listDirectory', { path: dirPath });
  if (listing) {
    mountedFolderState.cache.set(normalizePathKey(listing.path || dirPath), listing.entries || []);
  }
}

async function refreshAllExpandedFolderDirectories() {
  if (!mountedFolderState.rootPath) return;
  await refreshFolderDirectory(mountedFolderState.rootPath);
  for (const key of [...mountedFolderState.expandedDirs]) {
    if (key === normalizePathKey(mountedFolderState.rootPath)) continue;
    let foundActual = null;
    for (const entries of mountedFolderState.cache.values()) {
      for (const item of entries) {
        if (item.kind === 'directory' && normalizePathKey(item.path) === key) {
          foundActual = item.path;
          break;
        }
      }
      if (foundActual) break;
    }
    if (foundActual) {
      await refreshFolderDirectory(foundActual).catch(() => {
        mountedFolderState.expandedDirs.delete(key);
        mountedFolderState.cache.delete(key);
      });
    }
  }
  renderMountedFolderTree();
}

async function toggleMountedSubfolder(dirPath) {
  const key = normalizePathKey(dirPath);
  if (mountedFolderState.expandedDirs.has(key)) {
    mountedFolderState.expandedDirs.delete(key);
    renderMountedFolderTree();
    return;
  }
  if (!mountedFolderState.cache.has(key)) {
    await refreshFolderDirectory(dirPath);
  }
  mountedFolderState.expandedDirs.add(key);
  renderMountedFolderTree();
}

function renderMountedFolderTree() {
  const section = find('#mounted-folder-section');
  const tree = find('#mounted-folder-tree');
  if (!section || !tree) return;
  if (!mountedFolderState.rootPath) {
    section.hidden = true;
    tree.replaceChildren();
    return;
  }
  section.hidden = false;
  find('#mounted-folder-name').textContent = mountedFolderState.rootName;
  find('#mounted-folder-toggle').title = mountedFolderState.rootPath;
  find('#mounted-folder-toggle').setAttribute('aria-expanded', String(!mountedFolderState.sectionCollapsed));
  find('#mounted-folder-toggle').classList.toggle('collapsed', mountedFolderState.sectionCollapsed);
  tree.hidden = mountedFolderState.sectionCollapsed;
  tree.replaceChildren();
  if (mountedFolderState.sectionCollapsed) return;

  const activeDocKey = documentInfo.path ? normalizePathKey(documentInfo.path) : '';
  const rootEntries = mountedFolderState.cache.get(normalizePathKey(mountedFolderState.rootPath)) || [];
  if (!rootEntries.length) {
    const empty = document.createElement('p');
    empty.className = 'mounted-folder-empty';
    empty.textContent = '文件夹暂无 Markdown 文档，点击右上角 + 新建';
    tree.append(empty);
    createIcons({ icons: iconSet, nameAttr: 'data-lucide', attrs: { 'stroke-width': 1.7 } });
    return;
  }

  const renderNodes = (entries, depth, container) => {
    for (const item of entries) {
      const itemKey = normalizePathKey(item.path);
      const isDir = item.kind === 'directory';
      const isExpanded = isDir && mountedFolderState.expandedDirs.has(itemKey);
      const isActiveFile = !isDir && activeDocKey && itemKey === activeDocKey;

      const row = document.createElement('div');
      row.className = 'folder-tree-row' + (isActiveFile ? ' active' : '');
      row.dataset.treePath = item.path;
      row.dataset.treeKind = item.kind;
      row.dataset.treeName = item.name;
      row.style.setProperty('--tree-depth', String(depth));

      const mainBtn = document.createElement('button');
      mainBtn.type = 'button';
      mainBtn.className = 'folder-tree-item';
      mainBtn.setAttribute('role', 'treeitem');
      if (isDir) {
        mainBtn.dataset.folderTreeDir = item.path;
        mainBtn.setAttribute('aria-expanded', String(isExpanded));
      } else {
        mainBtn.dataset.folderTreeFile = item.path;
        if (isActiveFile) mainBtn.setAttribute('aria-current', 'page');
      }
      mainBtn.title = item.path;
      const caretHtml = isDir
        ? `<span class="folder-tree-caret${isExpanded ? ' expanded' : ''}">${icon('chevron-right')}</span>`
        : '<span class="folder-tree-caret-spacer"></span>';
      const itemIcon = isDir ? icon('folder-open') : icon('file-text');
      mainBtn.innerHTML = `${caretHtml}<span class="folder-tree-icon">${itemIcon}</span><span class="folder-tree-label"></span>`;
      mainBtn.querySelector('.folder-tree-label').textContent = item.name;

      const moreBtn = document.createElement('button');
      moreBtn.type = 'button';
      moreBtn.className = 'icon-button folder-tree-more';
      moreBtn.dataset.folderTreeMenu = item.path;
      moreBtn.title = `操作 ${item.name}`;
      moreBtn.setAttribute('aria-label', `操作 ${item.name}`);
      moreBtn.innerHTML = icon('more-horizontal');

      row.append(mainBtn, moreBtn);
      container.append(row);

      if (isDir && isExpanded) {
        const subEntries = mountedFolderState.cache.get(itemKey) || [];
        const subGroup = document.createElement('div');
        subGroup.className = 'folder-tree-children';
        subGroup.setAttribute('role', 'group');
        if (subEntries.length) {
          renderNodes(subEntries, depth + 1, subGroup);
        } else {
          const subEmpty = document.createElement('div');
          subEmpty.className = 'folder-tree-subempty';
          subEmpty.style.setProperty('--tree-depth', String(depth + 1));
          subEmpty.textContent = '（空文件夹）';
          subGroup.append(subEmpty);
        }
        container.append(subGroup);
      }
    }
  };

  renderNodes(rootEntries, 0, tree);
  createIcons({ icons: iconSet, nameAttr: 'data-lucide', attrs: { 'stroke-width': 1.7 } });
}

function closeFolderContextMenu() {
  const menu = find('#folder-context-menu');
  if (menu) menu.hidden = true;
}

function openFolderContextMenuAt(targetInfo, clientX, clientY) {
  folderContextMenuTarget = targetInfo;
  const menu = find('#folder-context-menu');
  if (!menu) return;
  const isDir = targetInfo.kind === 'directory';
  const openBtn = menu.querySelector('[data-folder-menu="open"]');
  if (openBtn) openBtn.hidden = isDir;
  menu.hidden = false;
  const rect = menu.getBoundingClientRect();
  const left = Math.max(8, Math.min(window.innerWidth - rect.width - 8, clientX));
  const top = Math.max(8, Math.min(window.innerHeight - rect.height - 8, clientY));
  menu.style.left = left + 'px';
  menu.style.top = top + 'px';
}

function promptFolderOperation({ title, label, initialValue = '', placeholder = '', confirmText = '确定', isDelete = false, message = '', onConfirm }) {
  find('#edit-title').textContent = title;
  const contentEl = find('#edit-content');
  if (isDelete) {
    contentEl.innerHTML = `<p class="folder-dialog-warning"></p>`;
    contentEl.querySelector('.folder-dialog-warning').textContent = message;
  } else {
    contentEl.innerHTML = `<label class="editor-label" for="folder-entry-input"></label><input type="text" id="folder-entry-input" class="folder-entry-input" spellcheck="false" autocomplete="off">`;
    contentEl.querySelector('label').textContent = label;
    const input = contentEl.querySelector('#folder-entry-input');
    input.value = initialValue;
    input.placeholder = placeholder;
  }
  const submit = find('#edit-dialog [type="submit"]');
  if (submit) {
    submit.hidden = false;
    submit.textContent = confirmText;
  }
  dialogApply = async () => {
    const val = isDelete ? '' : (find('#folder-entry-input')?.value || '').trim();
    if (!isDelete && !val) {
      toast('请输入有效名称。', true);
      return;
    }
    try {
      await onConfirm(val);
    } catch (error) {
      showError(error);
    } finally {
      if (submit) submit.textContent = '确定';
    }
  };
  find('#edit-dialog').showModal();
  const inp = find('#folder-entry-input');
  if (inp) {
    inp.focus();
    const dotIdx = inp.value.lastIndexOf('.');
    if (dotIdx > 0) inp.setSelectionRange(0, dotIdx);
    else inp.select();
  }
}

async function openFileFromFolderTree(filePath) {
  const opened = await call('openPath', { path: filePath });
  if (opened) {
    if (workspaceEnabled) await addOpenedDocuments(opened);
    else await loadDocument(opened);
    renderMountedFolderTree();
  }
}

function promptCreateFolderEntry(parentDir, kind = 'file') {
  if (!mountedFolderState.rootPath) {
    toast('请先打开一个本地文件夹。', true);
    return;
  }
  const targetParent = parentDir || mountedFolderState.rootPath;
  const isDir = kind === 'directory';
  promptFolderOperation({
    title: isDir ? '新建子文件夹' : '新建 Markdown 文档',
    label: isDir ? '文件夹名称' : '文档名称（自动补全 .md）',
    initialValue: isDir ? '新建目录' : '新建手稿.md',
    placeholder: isDir ? '例如：02-读书笔记' : '例如：设计思考.md',
    confirmText: '创建',
    onConfirm: async value => {
      const res = await call('createFolderEntry', { parentPath: targetParent, name: value, kind });
      mountedFolderState.expandedDirs.add(normalizePathKey(targetParent));
      await refreshAllExpandedFolderDirectories();
      if (res?.opened) {
        if (workspaceEnabled) await addOpenedDocuments(res.opened);
        else await loadDocument(res.opened);
        // Place cursor at the editable body line of the newly created Markdown file (not before `# 标题`)
        const endPos = documentSession.source.length;
        selection = { from: endPos, to: endPos };
        setSelection(endPos, endPos);
        if (activePane === 'source' && settings.source) sourceEditor.focus();
        else if (settings.rich) richEditor.focus();
        renderMountedFolderTree();
      }
      toast(isDir ? `已创建文件夹：${res?.entry?.name || value}` : `已新建文档：${res?.entry?.name || value}`);
    },
  });
}

function promptRenameFolderEntry(targetInfo) {
  if (!mountedFolderState.rootPath || !targetInfo?.path) return;
  promptFolderOperation({
    title: targetInfo.kind === 'directory' ? '重命名文件夹' : '重命名文档',
    label: '新名称',
    initialValue: targetInfo.name || '',
    confirmText: '重命名',
    onConfirm: async value => {
      if (value === targetInfo.name) return;
      const res = await call('renameFolderEntry', { path: targetInfo.path, newName: value });
      const relocated = Array.isArray(res?.relocated) ? res.relocated : [];
      for (const rel of relocated) {
        const entry = workspace.entries.get(rel.id);
        if (entry) {
          entry.info = { ...entry.info, name: rel.name, path: rel.path };
          if (entry.state?.info) {
            entry.state.info = { ...entry.state.info, name: rel.name, path: rel.path };
          }
        }
        if (rel.id === recoveryDocumentId) {
          documentInfo = { ...documentInfo, name: rel.name, path: rel.path };
        }
      }
      if (targetInfo.kind === 'directory') {
        const oldKey = normalizePathKey(targetInfo.path);
        const newKey = normalizePathKey(res?.entry?.path || '');
        if (mountedFolderState.expandedDirs.has(oldKey) && newKey) {
          mountedFolderState.expandedDirs.delete(oldKey);
          mountedFolderState.expandedDirs.add(newKey);
        }
        mountedFolderState.cache.delete(oldKey);
      }
      workspaceListSignature = '';
      renderWorkspace();
      updateStatus();
      await refreshAllExpandedFolderDirectories();
      toast(`已重命名为：${res?.entry?.name || value}`);
    },
  });
}

function promptDeleteFolderEntry(targetInfo) {
  if (!mountedFolderState.rootPath || !targetInfo?.path) return;
  const isDir = targetInfo.kind === 'directory';
  promptFolderOperation({
    title: isDir ? '删除文件夹' : '删除文档',
    isDelete: true,
    confirmText: '确认删除',
    message: isDir
      ? `确定要永久删除文件夹「${targetInfo.name}」及其内部文件吗？已打开的关联标签页将一并关闭。`
      : `确定要永久删除文档「${targetInfo.name}」吗？此操作不可撤销。`,
    onConfirm: async () => {
      const res = await call('deleteFolderEntry', { path: targetInfo.path });
      const closedIds = Array.isArray(res?.closedIds) ? res.closedIds : [];
      if (closedIds.length) {
        for (const id of closedIds) {
          workspace.entries.delete(id);
        }
        if (closedIds.includes(recoveryDocumentId)) {
          const remaining = workspaceEntries();
          if (remaining.length) {
            await switchDocument(remaining[0].id);
          } else {
            const fresh = await call('new', { placeholder: true });
            await loadDocument(fresh, false);
          }
        }
        workspaceListSignature = '';
        renderWorkspace();
      }
      mountedFolderState.expandedDirs.delete(normalizePathKey(targetInfo.path));
      mountedFolderState.cache.delete(normalizePathKey(targetInfo.path));
      await refreshAllExpandedFolderDirectories();
      toast(`已删除：${targetInfo.name}`);
    },
  });
}

// --- P1-2: Floating #table-tools Positioning & TSV/CSV Copy ---
let pinnedTableContext = null;
const TABLE_RECENT_ACTIONS_KEY = 'inklet.tableRecentSecondaryActions.v1';
let recentTableSecondaryActions = (() => {
  try {
    const raw = localStorage.getItem(TABLE_RECENT_ACTIONS_KEY);
    return updateRecentTableSecondaryActions(raw ? JSON.parse(raw) : [], '', 3);
  } catch {
    return [];
  }
})();
function renderRecentTableSecondaryActions() {
  const section = find('#table-more-recent-section');
  const container = find('#table-more-recent-items');
  if (!section || !container) return;
  const items = recentTableSecondaryActions
    .map(key => TABLE_SECONDARY_ACTION_CATALOG[key])
    .filter(Boolean);
  if (!items.length) {
    section.hidden = true;
    container.innerHTML = '';
    return;
  }
  section.hidden = false;
  container.innerHTML = items.map(meta => (
    `<button type="button" class="table-tool-pill table-recent-pill" data-table-recent-action="${meta.action}" data-table-recent="true" title="${meta.title}" aria-label="最近使用：${meta.label}">${meta.label}</button>`
  )).join('');
}
function recordRecentTableSecondaryAction(actionName) {
  if (!actionName || !Object.prototype.hasOwnProperty.call(TABLE_SECONDARY_ACTION_CATALOG, actionName)) return;
  recentTableSecondaryActions = updateRecentTableSecondaryActions(recentTableSecondaryActions, actionName, 3);
  try {
    localStorage.setItem(TABLE_RECENT_ACTIONS_KEY, JSON.stringify(recentTableSecondaryActions));
  } catch {}
  renderRecentTableSecondaryActions();
}
function clearAllTableStickyClearance(exceptWrap = null) {
  for (const wrap of document.querySelectorAll('#rich-editor .inklet-table[data-sticky-clearance]')) {
    if (wrap !== exceptWrap) {
      delete wrap.dataset.stickyClearance;
    }
  }
}
function setTableMoreMenuOpen(open) {
  const bar = find('#table-tools');
  const menu = find('#table-more-menu');
  const trigger = find('#table-more-trigger');
  const isOpen = Boolean(open);
  if (isOpen) renderRecentTableSecondaryActions();
  if (bar) {
    if (isOpen) bar.dataset.moreOpen = 'true';
    else delete bar.dataset.moreOpen;
  }
  if (menu) menu.classList.toggle('open', isOpen);
  if (trigger) {
    trigger.classList.toggle('active', isOpen);
    trigger.setAttribute('aria-expanded', String(isOpen));
  }
}
function setTableAffixEditorOpen(open, focusInput = false) {
  const editor = find('#table-affix-editor');
  const trigger = find('[data-action="table-affix-column"]');
  if (!editor) return;
  editor.hidden = !open;
  if (open) setTableMoreMenuOpen(false);
  if (trigger) {
    trigger.classList.toggle('active', Boolean(open));
    trigger.setAttribute('aria-expanded', String(Boolean(open)));
  }
  if (open && focusInput) {
    requestAnimationFrame(() => find('#table-affix-prefix')?.focus());
  }
}
function runTableColumnAffix(prefix = '', suffix = '') {
  const pre = String(prefix ?? '');
  const suf = String(suffix ?? '');
  if (!pre && !suf) {
    toast('请输入至少一个前缀或后缀字符', true);
    return false;
  }
  if (pinnedTableContext && richEditor?.view) {
    const ctxNow = richEditor.findActiveTableContext();
    if (!ctxNow && pinnedTableContext.tablePos < richEditor.view.state.doc.content.size) {
      const resOp = richEditor.applyActiveTableColumnAffix(pre, suf, pinnedTableContext);
      const applied = resOp.cmd(richEditor.view.state, richEditor.view.dispatch);
      syncTableToolsState();
      if (applied) {
        const r = resOp.getResult();
        const label = `${r.prefix}${r.prefix && r.suffix ? '…' : ''}${r.suffix}`;
        toast(r.wrapped
          ? `已为当前列 ${r.count} 个单元格添加前后缀 ${label}（可 Ctrl+Z 撤销）`
          : `已剥离当前列 ${r.count} 个单元格的前后缀 ${label}（可 Ctrl+Z 撤销）`);
        return true;
      }
    }
  }
  const res = richEditor.format('table-affix-column', { prefix: pre, suffix: suf });
  syncTableToolsState();
  if (res && res.count > 0) {
    const label = `${res.prefix}${res.prefix && res.suffix ? '…' : ''}${res.suffix}`;
    toast(res.wrapped
      ? `已为当前列 ${res.count} 个单元格添加前后缀 ${label}（可 Ctrl+Z 撤销）`
      : `已剥离当前列 ${res.count} 个单元格的前后缀 ${label}（可 Ctrl+Z 撤销）`);
    return true;
  }
  toast('当前列没有可添加或剥离前后缀的文本单元格', true);
  return false;
}
function syncTableToolsState() {
  const bar = find('#table-tools');
  if (!bar) return;
  if (activePane !== 'rich' || !settings.rich || find('dialog[open]:not(#command-palette-dialog)')) {
    pinnedTableContext = null;
    clearAllTableStickyClearance(null);
    richEditor.tables?.syncStickyHeaders?.();
    setTableAffixEditorOpen(false);
    setTableMoreMenuOpen(false);
    bar.hidden = true;
    return;
  }
  if (find('#command-palette-dialog[open]')) {
    clearAllTableStickyClearance(null);
    richEditor.tables?.syncStickyHeaders?.();
    setTableMoreMenuOpen(false);
    bar.hidden = true;
    return;
  }
  let ctx = richEditor.findActiveTableContext();
  if (ctx) {
    pinnedTableContext = ctx;
  } else if (pinnedTableContext) {
    ctx = pinnedTableContext;
  } else {
    pinnedTableContext = null;
  }
  if (!ctx) {
    clearAllTableStickyClearance(null);
    richEditor.tables?.syncStickyHeaders?.();
    setTableAffixEditorOpen(false);
    setTableMoreMenuOpen(false);
    bar.hidden = true;
    return;
  }
  let tableDom = richEditor.tables?.getDomElement?.(ctx.tableNode)?.querySelector('table') || null;
  if (!tableDom) {
    try {
      const domAt = richEditor.view.domAtPos(ctx.tableStart);
      const baseEl = domAt.node.nodeType === 1 ? domAt.node : domAt.node.parentElement;
      tableDom = baseEl?.closest?.('table') || baseEl?.querySelector?.('table') || null;
    } catch {}
  }
  if (!tableDom) {
    tableDom = document.getSelection()?.anchorNode?.parentElement?.closest('#rich-editor table');
  }
  if (!tableDom) {
    clearAllTableStickyClearance(null);
    richEditor.tables?.syncStickyHeaders?.();
    setTableMoreMenuOpen(false);
    bar.hidden = true;
    return;
  }
  const activeAlign = richEditor.activeTableColumnAlign() || 'left';
  for (const btn of bar.querySelectorAll('[data-table-align]')) {
    const isPressed = btn.dataset.tableAlign === activeAlign;
    btn.classList.toggle('active', isPressed);
    btn.setAttribute('aria-pressed', String(isPressed));
  }
  const isFrozen = richEditor.isActiveTableFirstColFrozen(ctx);
  const freezeBtn = bar.querySelector('[data-action="table-freeze-col"]');
  if (freezeBtn) {
    freezeBtn.classList.toggle('active', isFrozen);
    freezeBtn.setAttribute('aria-pressed', String(isFrozen));
    freezeBtn.textContent = isFrozen ? '已冻首列' : '冻结首列';
  }
  const vs = richEditor.activeTableViewSortState(ctx);
  const activeCol = ctx.columns?.[0] ?? 0;
  const isSortedOnCol = Boolean(vs && vs.col === activeCol);
  const hasAnyViewSort = Boolean(vs);
  const viewSortBtn = bar.querySelector('[data-action="table-view-sort"]');
  if (viewSortBtn) {
    viewSortBtn.classList.toggle('active', hasAnyViewSort);
    viewSortBtn.setAttribute('aria-pressed', String(hasAnyViewSort));
    viewSortBtn.textContent = isSortedOnCol
      ? (vs.dir === 'asc' ? '视图↑' : '视图↓')
      : (hasAnyViewSort ? '恢复原序' : '视图⇅');
  }
  const resetWidthBtn = bar.querySelector('[data-action="table-reset-colwidth"]');
  if (resetWidthBtn) {
    resetWidthBtn.hidden = !richEditor.hasActiveTableCustomWidths(ctx);
  }
  const dupState = richEditor.activeTableDuplicateCheckState(ctx);
  const isCheckedOnCol = Boolean(dupState && dupState.col === activeCol);
  const dupBtn = bar.querySelector('[data-action="table-highlight-duplicates"]');
  if (dupBtn) {
    dupBtn.classList.toggle('active', Boolean(dupState));
    dupBtn.setAttribute('aria-pressed', String(Boolean(dupState)));
    dupBtn.textContent = isCheckedOnCol && dupState.dupCount > 0 ? `查重(${dupState.dupCount})` : '查重';
  }
  const moreTrigger = find('#table-more-trigger');
  if (moreTrigger) {
    const hasSecondaryState = Boolean(isFrozen || hasAnyViewSort || dupState || !find('#table-affix-editor')?.hidden);
    if (hasSecondaryState) moreTrigger.dataset.hasState = 'true';
    else delete moreTrigger.dataset.hasState;
  }
  const colStatsEl = find('#table-col-stats');
  if (colStatsEl) {
    const colStats = richEditor.activeTableColumnStats();
    if (colStats) {
      colStatsEl.hidden = false;
      colStatsEl.textContent = colStats.summaryText;
      colStatsEl.dataset.statsDetail = colStats.detailText;
      colStatsEl.title = `${colStats.detailText}（点击复制）`;
    } else {
      colStatsEl.hidden = true;
      colStatsEl.textContent = '';
      delete colStatsEl.dataset.statsDetail;
    }
  }
  bar.hidden = false;
  const paneRect = find('#rich-editor').getBoundingClientRect();
  const tableRect = tableDom.getBoundingClientRect();
  if (tableRect.bottom < paneRect.top + 24 || tableRect.top > paneRect.bottom - 24) {
    clearAllTableStickyClearance(null);
    richEditor.tables?.syncStickyHeaders?.();
    setTableMoreMenuOpen(false);
    bar.hidden = true;
    return;
  }
  const isCompact = paneRect.width > 0 && paneRect.width < 620;
  if (isCompact) bar.dataset.compact = 'true';
  else delete bar.dataset.compact;

  const searchPanelEl = find('#search-panel');
  const searchRect = (searchPanelEl && !searchPanelEl.hidden) ? searchPanelEl.getBoundingClientRect() : null;
  const placement = computeTableToolbarPlacement({
    paneRect,
    tableRect,
    searchRect,
    viewportWidth: window.innerWidth,
    viewportHeight: window.innerHeight,
    barWidth: bar.offsetWidth || 380,
    barHeight: bar.offsetHeight || 36,
    compactThreshold: 620,
  });
  bar.dataset.dock = placement.dockMode;
  bar.style.left = `${placement.left}px`;
  bar.style.top = `${placement.top}px`;

  const tableWrap = tableDom.closest('.inklet-table');
  clearAllTableStickyClearance(tableWrap);
  if (tableWrap) {
    if (placement.stickyClearancePx > 0) {
      tableWrap.dataset.stickyClearance = String(placement.stickyClearancePx);
      tableWrap.style.setProperty('--table-sticky-clearance', `${placement.stickyClearancePx}px`);
    } else {
      delete tableWrap.dataset.stickyClearance;
      tableWrap.style.removeProperty('--table-sticky-clearance');
    }
    richEditor.tables?.syncStickyHeaders?.();
  }

  const menu = find('#table-more-menu');
  if (menu) {
    menu.classList.toggle('flip-up', placement.flipUp);
  }
}

async function copyActiveTable(kind = 'tsv') {
  const content = richEditor.exportActiveTable(kind);
  if (!content) {
    toast('未检测到活动表格', true);
    return;
  }
  window.__lastCopiedTableText = content;
  window.__lastCopiedTableKind = kind;
  try {
    await navigator.clipboard?.writeText?.(content);
  } catch {}
  toast(kind === 'markdown' ? '已复制整张表格为 Markdown' : kind === 'csv' ? '已复制表格为 CSV' : '已复制表格为 TSV（可直接粘贴到 Excel）');
}

async function copyActiveTableColumn() {
  const ctx = richEditor.findActiveTableContext() || pinnedTableContext;
  const payload = richEditor.exportActiveTableColumn({ includeHeader: true, ctxOverride: ctx });
  if (!payload?.text) {
    toast('未检测到可复制的活动列', true);
    return;
  }
  window.__lastCopiedTableColumn = payload.text;
  try {
    await navigator.clipboard?.writeText?.(payload.text);
  } catch {}
  const colLabel = payload.columns.length > 1
    ? `${payload.columns.length} 列`
    : (payload.header ? `「${payload.header}」列` : `第 ${payload.columns[0] + 1} 列`);
  toast(`已复制${colLabel}数据（共 ${payload.rowCount} 行）`);
}

async function copyActiveTableRow() {
  const ctx = richEditor.findActiveTableContext() || pinnedTableContext;
  const payload = richEditor.exportActiveTableRow({ ctxOverride: ctx });
  if (!payload || typeof payload.text !== 'string' || !payload.rows?.length) {
    toast('未检测到可复制的活动行', true);
    return;
  }
  window.__lastCopiedTableRow = payload.text;
  try {
    await navigator.clipboard?.writeText?.(payload.text);
  } catch {}
  const rowLabel = payload.rows.length > 1
    ? `${payload.rows.length} 行`
    : (payload.isHeader ? '表头行' : `第 ${payload.rows[0]} 行`);
  toast(`已复制${rowLabel}数据（共 ${payload.colCount} 列）`);
}

// --- P1-3: Global Command Palette + Word & Reading Statistics Popover ---
let recentCommandPaletteIds = [];
try {
  const savedRecent = JSON.parse(localStorage.getItem('inklet:recent-commands') || '[]');
  if (Array.isArray(savedRecent)) recentCommandPaletteIds = savedRecent.slice(0, 8);
} catch {}
let commandPaletteActiveIndex = 0;
let commandPaletteCurrentItems = [];

function buildCommandPaletteCatalog() {
  const scMap = Object.fromEntries(shortcutCommands.map(cmd => [cmd.id, shortcutFor(cmd, settings.shortcuts || {})]));
  const items = [
    { id: 'cmd:new', category: '文件与目录', label: '新建文档', shortcut: scMap['new'] || 'Ctrl+N', icon: 'file-plus-2', keywords: 'new file create 新建 草稿', run: () => action('new') },
    { id: 'cmd:open', category: '文件与目录', label: '打开本地文件…', shortcut: scMap['open'] || 'Ctrl+O', icon: 'folder-open', keywords: 'open file 打开文档', run: () => action('open') },
    { id: 'cmd:open-folder', category: '文件与目录', label: '打开本地文件夹目录…', shortcut: '', icon: 'folder-plus', keywords: 'open folder directory vault 打开文件夹 目录树 知识库', run: () => action('open-folder') },
    { id: 'cmd:save', category: '文件与目录', label: '保存当前文档', shortcut: scMap['save'] || 'Ctrl+S', icon: 'save', keywords: 'save 保存', run: () => action('save') },
    { id: 'cmd:save-as', category: '文件与目录', label: '另存为…', shortcut: scMap['save-as'] || 'Ctrl+Shift+S', icon: 'save-all', keywords: 'save as 另存为', run: () => action('save-as') },
    { id: 'cmd:reveal-explorer', category: '文件与目录', label: '在资源管理器中显示当前文档', shortcut: '', icon: 'external-link', keywords: 'reveal explorer folder 打开所在文件夹 资源管理器', run: () => call('revealInExplorer', { path: documentInfo.path || mountedFolderState.rootPath || '' }) },
    { id: 'cmd:view-rich', category: '视图与专注', label: '切换至纯阅读编辑视图', shortcut: '', icon: 'book-open', keywords: 'rich view reader 阅读模式 单栏', run: () => action('rich') },
    { id: 'cmd:view-split', category: '视图与专注', label: '切换至双栏对照视图', shortcut: '', icon: 'columns-2', keywords: 'split dual pane 双栏 源码对照', run: () => action('view-split') },
    { id: 'cmd:view-source', category: '视图与专注', label: '切换至纯 Markdown 源码视图', shortcut: '', icon: 'code-2', keywords: 'source markdown code 源码模式', run: () => action('source') },
    { id: 'cmd:sidebar', category: '视图与专注', label: settings.sidebar ? '隐藏左侧文档导航栏' : '展开左侧文档导航栏', shortcut: scMap['sidebar'] || 'Ctrl+Shift+O', icon: 'panel-left-open', keywords: 'sidebar outline workspace 侧边栏 大纲 目录', run: () => action('sidebar') },
    { id: 'cmd:focus', category: '视图与专注', label: settings.focus ? '退出专注模式' : '开启专注模式', shortcut: scMap['focus'] || 'F8', icon: 'focus', keywords: 'focus zen 专注 沉浸', run: () => action('focus') },
    { id: 'cmd:toolbar-compact', category: '视图与专注', label: settings.toolbarCompact ? '展开完整排版工具栏' : '精简排版工具栏（阅读极简模式）', shortcut: '', icon: 'more-horizontal', keywords: 'toolbar compact minimal 精简 工具栏 收起 极简', run: () => action('toggle-toolbar-compact') },
    { id: 'cmd:focus-spotlight', category: '视图与专注', label: settings.focusSpotlight ? '关闭专注段落聚光灯' : '开启专注段落聚光灯（淡化非当前段）', shortcut: '', icon: 'focus', keywords: 'spotlight paragraph dim 聚光灯 段落专注 淡化', run: () => { settings.focusSpotlight = !settings.focusSpotlight; if (settings.focusSpotlight && !settings.focus) settings.focus = true; applySettings(); toast(settings.focusSpotlight ? '已开启段落聚光灯专注' : '已关闭段落聚光灯'); } },
    { id: 'cmd:typewriter', category: '视图与专注', label: settings.typewriter ? '关闭打字机居中滚动' : '开启打字机居中滚动', shortcut: scMap['typewriter'] || 'F9', icon: 'align-center', keywords: 'typewriter 打字机 居中', run: () => action('typewriter') },
    { id: 'cmd:format-typography', category: '排版与插入', label: '一键中英混排与空白规范美化（可撤销）', shortcut: scMap['format-typography'] || 'Ctrl+Shift+F', icon: 'pencil', keywords: 'format typography cjk spacing pangu 排版 美化 中英文 空格 规范', run: () => action('format-typography') },
    { id: 'cmd:time-machine', category: '文件与目录', label: '打开当前文档时光机（本地历史快照对比与恢复）', shortcut: '', icon: 'history', keywords: 'snapshot time machine version diff 时光机 本地历史 版本对比 恢复快照', run: () => openHistoryModal('snapshots') },
    { id: 'cmd:mindmap', category: '视图与专注', label: '打开章节结构思维导图', shortcut: '', icon: 'workflow', keywords: 'mindmap outline graph 思维导图 脑图 结构图', run: () => action('open-mindmap') },
    { id: 'cmd:fold-all-headings', category: '视图与专注', label: '收起全部章节内容（仅保留标题骨架）', shortcut: '', icon: 'chevron-right', keywords: 'fold collapse headings sections 收起 折叠 全部章节 标题', run: () => action('fold-all-headings') },
    { id: 'cmd:unfold-all-headings', category: '视图与专注', label: '展开全部已收起章节', shortcut: '', icon: 'chevron-down', keywords: 'unfold expand headings sections 展开 全部章节 标题', run: () => action('unfold-all-headings') },
    { id: 'cmd:outline-toggle-fold-all', category: '视图与专注', label: '目录侧栏：一键折叠 / 展开全部目录层级', shortcut: '', icon: 'panel-left-open', keywords: 'outline tree collapse expand all 目录 大纲 树 一键 折叠全部 展开全部 层级', run: () => { if (!settings.sidebar) { settings.sidebar = true; applySettings(); } setNavigationTab('outline'); action('outline-toggle-fold-all'); } },
    { id: 'cmd:highlight-index', category: '视图与专注', label: '打开阅读高亮标记索引（跳转与管理）', shortcut: '', icon: 'highlighter', keywords: 'highlight mark index 标记 高亮 批注 索引', run: () => action('toggle-highlight-index') },
    { id: 'cmd:word-stats', category: '视图与专注', label: '查看详细字数与阅读时长统计', shortcut: '', icon: 'file-text', keywords: 'word count statistics reading time 字数统计 阅读时间', run: () => openWordStatsPopover(true) },
    { id: 'cmd:search', category: '搜索与编辑', label: '在当前文档中查找与替换', shortcut: scMap['search'] || 'Ctrl+F', icon: 'search', keywords: 'find search replace regex 查找 替换 正则', run: () => action('search') },
    { id: 'cmd:workspace-search', category: '搜索与编辑', label: '跨文档工作空间全文检索', shortcut: '', icon: 'search', keywords: 'workspace global search 跨文档 全文搜索', run: () => { if (!settings.sidebar) { settings.sidebar = true; applySettings(); } setNavigationTab('workspace'); find('#workspace-search-input')?.focus(); } },
    { id: 'cmd:format-h1', category: '排版与插入', label: '设为一级标题 (H1)', shortcut: '', icon: 'heading-1', keywords: 'h1 heading 1 一级标题', run: () => action('heading-1') },
    { id: 'cmd:format-h2', category: '排版与插入', label: '设为二级标题 (H2)', shortcut: '', icon: 'heading-2', keywords: 'h2 heading 2 二级标题', run: () => action('heading-2') },
    { id: 'cmd:format-h3', category: '排版与插入', label: '设为三级标题 (H3)', shortcut: '', icon: 'heading-3', keywords: 'h3 heading 3 三级标题', run: () => action('heading-3') },
    { id: 'cmd:section-promote', category: '排版与插入', label: '当前章节标题整体升级（含子章节 H3→H2）', shortcut: '', icon: 'heading-1', keywords: 'heading promote section level up 章节 标题 整体 升级 提升 层级', run: () => action('heading-promote-section') },
    { id: 'cmd:section-demote', category: '排版与插入', label: '当前章节标题整体降级（含子章节 H2→H3）', shortcut: '', icon: 'heading-3', keywords: 'heading demote section level down 章节 标题 整体 降级 下调 层级', run: () => action('heading-demote-section') },
    { id: 'cmd:task-move-up', category: '排版与插入', label: '任务列表当前待办项上移', shortcut: 'Alt+↑', icon: 'check', keywords: 'task todo list move up reorder 待办 任务 清单 上移 排序', run: () => action('task-move-up') },
    { id: 'cmd:task-move-down', category: '排版与插入', label: '任务列表当前待办项下移', shortcut: 'Alt+↓', icon: 'check', keywords: 'task todo list move down reorder 待办 任务 清单 下移 排序', run: () => action('task-move-down') },
    { id: 'cmd:insert-callout-note', category: '排版与插入', label: '插入/转为 备注提示块 ([!NOTE])', shortcut: '', icon: 'info', keywords: 'callout alert note 提示块 备注 说明', run: () => action('callout-note') },
    { id: 'cmd:insert-callout-tip', category: '排版与插入', label: '插入/转为 技巧建议块 ([!TIP])', shortcut: '', icon: 'book-open', keywords: 'callout alert tip 技巧 建议 最佳实践', run: () => action('callout-tip') },
    { id: 'cmd:insert-callout-important', category: '排版与插入', label: '插入/转为 重要高亮块 ([!IMPORTANT])', shortcut: '', icon: 'highlighter', keywords: 'callout alert important 重要 核心 要点', run: () => action('callout-important') },
    { id: 'cmd:insert-callout-warning', category: '排版与插入', label: '插入/转为 注意警示块 ([!WARNING])', shortcut: '', icon: 'info', keywords: 'callout alert warning 注意 警示 风险', run: () => action('callout-warning') },
    { id: 'cmd:insert-callout-caution', category: '排版与插入', label: '插入/转为 高危警告块 ([!CAUTION])', shortcut: '', icon: 'info', keywords: 'callout alert caution danger 警告 高危 禁止', run: () => action('callout-caution') },
    { id: 'cmd:callout-default-fold', category: '排版与插入', label: '提示块：切换默认折叠标记 ([!TYPE] ↔ + ↔ -)', shortcut: '', icon: 'info', keywords: 'callout fold default collapse expand plus minus 提示块 默认折叠 默认展开 默认收起 折叠标记', run: () => action('callout-default-fold') },
    { id: 'cmd:callout-rename-title', category: '排版与插入', label: '提示块：自定义提示块标题 ([!TYPE] 标题)', shortcut: '', icon: 'pencil', keywords: 'callout rename title custom header 提示块 自定义标题 改标题 重命名', run: () => action('callout-rename-title') },
    { id: 'cmd:quote-unwrap', category: '排版与插入', label: '解除引用/提示块层级（还原为正文段落）', shortcut: '', icon: 'quote', keywords: 'blockquote callout unwrap lift plain paragraph 解除引用 取消引用 还原正文 提示块', run: () => action('quote-unwrap') },
    { id: 'cmd:quote-merge', category: '排版与插入', label: '合并相邻引用块（合并连续 > 引用）', shortcut: '', icon: 'quote', keywords: 'blockquote merge join adjacent 合并引用 相邻引用 连续引用', run: () => action('quote-merge') },
    { id: 'cmd:insert-table', category: '排版与插入', label: '插入 Markdown 表格…', shortcut: '', icon: 'table-2', keywords: 'table insert 插入表格', run: () => action('table') },
    { id: 'cmd:table-col-left', category: '排版与插入', label: '表格当前列左移', shortcut: 'Alt+Shift+←', icon: 'table-2', keywords: 'table column move left 表格 列左移 左移列', run: () => action('column-move-left') },
    { id: 'cmd:table-col-right', category: '排版与插入', label: '表格当前列右移', shortcut: 'Alt+Shift+→', icon: 'table-2', keywords: 'table column move right 表格 列右移 右移列', run: () => action('column-move-right') },
    { id: 'cmd:table-copy-column', category: '排版与插入', label: '复制表格当前列数据', shortcut: '', icon: 'copy', keywords: 'table copy column 表格 拷列 复制当前列 提取列', run: () => action('table-copy-column') },
    { id: 'cmd:table-clear-column', category: '排版与插入', label: '清空表格当前列数据（保留表头）', shortcut: '', icon: 'table-2', keywords: 'table clear column 表格 清列 清空列 保留表头', run: () => action('table-clear-column') },
    { id: 'cmd:insert-code', category: '排版与插入', label: '插入代码块…', shortcut: '', icon: 'code-2', keywords: 'code block fence 代码块', run: () => action('code-block') },
    { id: 'cmd:code-format', category: '排版与插入', label: '代码块美化格式化（JSON / YAML 2 空格缩进）', shortcut: '', icon: 'code-2', keywords: 'code format json yaml pretty 美化 格式化 代码块 缩进', run: () => action('code-format') },
    { id: 'cmd:code-normalize-indent', category: '排版与插入', label: '代码块规范缩进（剥离公共缩进与行尾空白）', shortcut: '', icon: 'code-2', keywords: 'code normalize dedent indent tab 代码块 规范缩进 去缩进 清理空白', run: () => action('code-normalize-indent') },
    { id: 'cmd:code-toggle-linenos', category: '排版与插入', label: '代码块：显示 / 隐藏当前代码块独立行号', shortcut: '', icon: 'code-2', keywords: 'code block line numbers linenos toggle 代码块 行号 独立行号 切换', run: () => action('code-toggle-linenos') },
    { id: 'cmd:code-clear-highlights', category: '排版与插入', label: '代码块：清除当前代码块全部高亮行标记', shortcut: '', icon: 'code-2', keywords: 'code block highlight clear lines 代码块 高亮行 清除 取消高亮', run: () => action('code-clear-highlights') },
    { id: 'cmd:code-copy-details', category: '导出与分享', label: '代码块：复制为 <details> 折叠块', shortcut: '', icon: 'copy', keywords: 'code block copy details summary collapsible 折叠块 复制 代码块 details', run: () => action('code-copy-details') },
    { id: 'cmd:code-copy-quote', category: '导出与分享', label: '代码块：复制为 > 引用代码块', shortcut: '', icon: 'quote', keywords: 'code block copy blockquote quote 引用块 复制 代码块', run: () => action('code-copy-quote') },
    { id: 'cmd:insert-math', category: '排版与插入', label: '插入 LaTeX 数学公式块…', shortcut: '', icon: 'sigma', keywords: 'math latex formula 数学公式', run: () => action('math') },
    { id: 'cmd:insert-diagram', category: '排版与插入', label: '插入 Mermaid 流程图…', shortcut: '', icon: 'workflow', keywords: 'mermaid diagram chart 流程图 时序图', run: () => action('diagram') },
    { id: 'cmd:table-copy-row', category: '排版与插入', label: '复制当前表格行内容 (TSV)', shortcut: '', icon: 'rows-3', keywords: 'table copy row tsv 复制 表格 当前行 拷行', run: () => action('table-copy-row') },
    { id: 'cmd:table-duplicate-row', category: '排版与插入', label: '克隆当前表格行到下方', shortcut: 'Alt+Shift+↓', icon: 'rows-3', keywords: 'table duplicate clone row 克隆 复制行 复行 表格', run: () => action('table-duplicate-row') },
    { id: 'cmd:table-clear-row', category: '排版与插入', label: '清空表格当前行内容（保留行结构）', shortcut: '', icon: 'rows-3', keywords: 'table clear row 表格 清行 清空当前行 保留行结构', run: () => action('table-clear-row') },
    { id: 'cmd:table-compact-empty-rows', category: '排版与插入', label: '移除表格内全部空白数据行', shortcut: '', icon: 'rows-3', keywords: 'table compact remove empty rows 表格 去空行 删除空行 紧凑化', run: () => action('table-compact-empty-rows') },
    { id: 'cmd:table-format-numbers', category: '排版与插入', label: '表格当前列千分位数字格式化', shortcut: '', icon: 'table-2', keywords: 'table format thousands number comma 表格 千分位 数字 金额 格式化 逗号', run: () => action('table-format-numbers') },
    { id: 'cmd:table-code-column', category: '排版与插入', label: '表格当前列批量包裹 / 解除行内代码 (`code`)', shortcut: '', icon: 'code-2', keywords: 'table column inline code backtick wrap unwrap 表格 代码列 反引号 字段名 等宽 批量包裹', run: () => action('table-code-column') },
    { id: 'cmd:table-affix-column', category: '排版与插入', label: '表格当前列批量添加 / 剥离前后缀（￥ / $ / % / 单位）…', shortcut: '', icon: 'table-2', keywords: 'table column prefix suffix unit currency percent affix 表格 前缀 后缀 前后缀 单位 货币 百分号 批量', run: () => { syncTableToolsState(); setTableAffixEditorOpen(true, true); } },
    { id: 'cmd:table-case-upper', category: '排版与插入', label: '表格当前列批量转为全大写 (UPPERCASE)', shortcut: '', icon: 'table-2', keywords: 'table column uppercase case 表格 当前列 大写 全大写 大小写', run: () => action('table-case-upper') },
    { id: 'cmd:table-case-lower', category: '排版与插入', label: '表格当前列批量转为全小写 (lowercase)', shortcut: '', icon: 'table-2', keywords: 'table column lowercase case 表格 当前列 小写 全小写 大小写', run: () => action('table-case-lower') },
    { id: 'cmd:table-case-title', category: '排版与插入', label: '表格当前列批量转为首字母大写 (Title Case)', shortcut: '', icon: 'table-2', keywords: 'table column title case capitalize 表格 当前列 首字母大写 大小写', run: () => action('table-case-title') },
    { id: 'cmd:table-trim-column', category: '排版与插入', label: '表格当前列批量清理首尾空白与多余空格', shortcut: '', icon: 'table-2', keywords: 'table column trim whitespace spaces 表格 当前列 去空 去空白 清理空格', run: () => action('table-trim-column') },
    { id: 'cmd:table-swap-header', category: '排版与插入', label: '表格首行与表头一键互换 (首行↔表头)', shortcut: '', icon: 'table-2', keywords: 'table swap header first row 表格 表头 首行 互换 交换', run: () => action('table-swap-header') },
    { id: 'cmd:table-transpose', category: '排版与插入', label: '表格行列一键转置 (R×C ↔ C×R)', shortcut: '', icon: 'table-2', keywords: 'table transpose rows columns pivot 表格 转置 行列互换 行转列 列转行', run: () => action('table-transpose') },
    { id: 'cmd:table-freeze-col', category: '排版与插入', label: '表格首列横向冻结 / 解冻（不改动源码）', shortcut: '', icon: 'columns-2', keywords: 'table freeze sticky first column 表格 冻结首列 固定首列 横向滚动', run: () => action('table-freeze-col') },
    { id: 'cmd:table-highlight-duplicates', category: '排版与插入', label: '表格当前列重复项视图查重标记', shortcut: '', icon: 'table-2', keywords: 'table duplicate check highlight column 表格 查重 重复项 重复值 标记', run: () => action('table-highlight-duplicates') },
    { id: 'cmd:table-dedup-column', category: '排版与插入', label: '表格按当前列一键去重（仅保留唯一行）', shortcut: '', icon: 'table-2', keywords: 'table deduplicate unique rows column remove duplicates 表格 去重 唯一行 删除重复行 按列去重', run: () => action('table-dedup-column') },
    { id: 'cmd:table-number-column', category: '排版与插入', label: '表格当前列一键自动编号 / 生成序号列 (1, 2, 3…)', shortcut: '', icon: 'list-ordered', keywords: 'table number sequence auto index column 表格 编号 自动编号 序号列 连续序号', run: () => action('table-number-column') },
    { id: 'cmd:table-fill-blanks', category: '排版与插入', label: '表格空白单元格批量填入占位符（—）', shortcut: '', icon: 'table-2', keywords: 'table fill blank empty cells placeholder 表格 补空位 填充 空白 单元格 占位符', run: () => action('table-fill-blanks') },
    { id: 'cmd:table-align-all-left', category: '排版与插入', label: '表格全表列统一左对齐', shortcut: '', icon: 'align-left', keywords: 'table align all left unify 表格 全表 统一 左对齐', run: () => action('table-align-all-left') },
    { id: 'cmd:table-align-all-center', category: '排版与插入', label: '表格全表列统一居中对齐', shortcut: '', icon: 'align-center', keywords: 'table align all center unify 表格 全表 统一 居中对齐', run: () => action('table-align-all-center') },
    { id: 'cmd:table-align-all-right', category: '排版与插入', label: '表格全表列统一右对齐', shortcut: '', icon: 'align-right', keywords: 'table align all right unify 表格 全表 统一 右对齐', run: () => action('table-align-all-right') },
    { id: 'cmd:edit-link', category: '排版与插入', label: '行内编辑当前位置超链接…', shortcut: '', icon: 'link', keywords: 'link edit url href 编辑 链接 地址 标题', run: () => enterLinkInlineEdit() },
    { id: 'cmd:code-rename-title', category: '排版与插入', label: '代码块：行内修改或新增头部文件名标题 (title="...")', shortcut: '', icon: 'code-2', keywords: 'code block rename title filename header 代码块 标题 文件名 重命名 头部标签', run: () => action('code-rename-title') },
    { id: 'cmd:task-toggle-all', category: '排版与插入', label: '任务列表：全选完成 / 重置当前列表全部任务', shortcut: '', icon: 'check', keywords: 'task todo checklist check all uncheck reset toggle 待办 任务列表 全选 全部完成 重置全部 批量勾选', run: () => action('task-toggle-all') },
    { id: 'cmd:task-copy-pending', category: '阅读与标记', label: '任务列表：一键仅复制未完成任务清单为 Markdown', shortcut: '', icon: 'copy', keywords: 'task todo copy pending uncompleted markdown 待办 任务列表 复制 未完成 清单', run: () => action('task-copy-pending') },
    { id: 'cmd:task-copy-completed', category: '阅读与标记', label: '任务列表：一键仅复制已完成任务清单为 Markdown', shortcut: '', icon: 'copy', keywords: 'task todo copy completed done markdown 待办 任务列表 复制 已完成 清单', run: () => action('task-copy-completed') },
    { id: 'cmd:task-filter-pending', category: '阅读与标记', label: '任务列表：仅看未完成 / 显示全部（不改动原文）', shortcut: '', icon: 'check', keywords: 'task todo checklist filter pending hide completed 待办 任务列表 仅看未完成 隐藏已完成 筛选 只读', run: () => action('task-filter-pending') },
    { id: 'cmd:task-due-today', category: '排版与插入', label: '任务列表：添加 / 移除今日截止标记 (📅 YYYY-MM-DD)', shortcut: 'Alt+D', icon: 'check', keywords: 'task todo due today deadline date 待办 任务列表 今日截止 截止日期 期限', run: () => action('task-due-today') },
    { id: 'cmd:task-sort-completed', category: '排版与插入', label: '任务列表：将已勾选任务自动沉底', shortcut: '', icon: 'check', keywords: 'task todo checklist sort completed 待办 任务列表 已完成 沉底 排序 归底', run: () => action('task-sort-completed') },
    { id: 'cmd:task-prune-completed', category: '排版与插入', label: '任务列表：清理已勾选的完成项', shortcut: '', icon: 'trash-2', keywords: 'task todo checklist clear prune archive completed 待办 任务列表 清理 删除 已完成 归档', run: () => action('task-prune-completed') },
    { id: 'cmd:footnote-renumber', category: '排版与插入', label: '脚注：按正文引用顺序一键重排全文数字脚注编号 ([^1], [^2]…)', shortcut: '', icon: 'list-ordered', keywords: 'footnote renumber sequence citation 脚注 重排 顺序编号 引用编号', run: () => action('footnote-renumber') },
    { id: 'cmd:outline-copy-section', category: '阅读与标记', label: '目录：复制当前章节及子章节纯净 Markdown', shortcut: '', icon: 'copy', keywords: 'outline section heading copy markdown 目录 章节 复制 当前章节 纯净', run: () => action('outline-copy-section') },
    { id: 'cmd:section-focus-lock', category: '阅读与标记', label: richEditor.sectionFocusLock ? '章节专注锁定：关闭（恢复全篇正常显示）' : '章节专注锁定：开启（仅高亮当前小节，其余半透明弱化）', shortcut: '', icon: 'focus', keywords: 'section focus lock dim current chapter 章节专注 专注锁定 仅看当前节 半透明', run: () => action('section-focus-lock') },
    { id: 'cmd:image-copy-markdown', category: '导出与分享', label: '图片：复制当前选中图片为标准 Markdown 链接', shortcut: '', icon: 'copy', keywords: 'image copy markdown link 图片 复制 链接', run: () => action('image-copy-markdown') },
    { id: 'cmd:image-copy-html', category: '导出与分享', label: '图片：复制当前选中图片为带尺寸/对齐的 HTML <img> 标签', shortcut: '', icon: 'code-2', keywords: 'image copy html img tag width align 图片 复制 HTML 标签 尺寸 对齐', run: () => action('image-copy-html') },
    { id: 'cmd:export', category: '导出与分享', label: '导出文档 (PDF / HTML / Word)…', shortcut: scMap['print'] || 'Ctrl+P', icon: 'download', keywords: 'export pdf html docx word print 导出 打印', run: () => action('print') },
    { id: 'cmd:export-preflight-check', category: '导出与分享', label: '导出文档前规范化预检摘要（空链接 / 断链锚点 / 未定义脚注 / 未闭合围栏）', shortcut: '', icon: 'check', keywords: 'export preflight lint check broken link anchor fence footnote 导出 预检 规范 检查 断链 锚点', run: () => action('export-preflight-check') },
    { id: 'cmd:copy-rich', category: '导出与分享', label: '复制全文为公众号/飞书内联富文本', shortcut: '', icon: 'copy', keywords: 'copy rich html wechat feishu 富文本 公众号 飞书', run: () => copyMarkdownAsRichText(documentSession.source) },
    { id: 'cmd:share-card', category: '导出与分享', label: '生成高清分享长图卡片…', shortcut: '', icon: 'image-plus', keywords: 'share card png poster 分享长图 卡片 海报', run: () => openShareCardDialog(documentSession.source.slice(Math.min(selection.from, selection.to), Math.max(selection.from, selection.to))) },
    { id: 'cmd:extract-embedded', category: '工具与设置', label: '提取文档内嵌 Base64 图片到本地归档目录', shortcut: '', icon: 'image-plus', keywords: 'extract base64 embedded image 提取 内嵌图片 本地目录', run: () => handleExtractEmbeddedImages() },
    { id: 'cmd:clean-orphan-assets', category: '工具与设置', label: '扫描并清理本地归档目录未引用图片…', shortcut: '', icon: 'trash-2', keywords: 'orphan clean unused assets 清理 孤立 未引用 图片资源', run: () => handleScanOrphanAssets() },
    { id: 'cmd:toggle-line-numbers', category: '工具与设置', label: settings.sourceLineNumbers !== false ? '隐藏源码编辑器行号' : '显示源码编辑器行号', shortcut: '', icon: 'code-2', keywords: 'line numbers gutter 源码 行号', run: () => { settings.sourceLineNumbers = settings.sourceLineNumbers === false; applySettings(); toast(settings.sourceLineNumbers ? '已显示源码行号' : '已隐藏源码行号'); } },
    { id: 'cmd:toggle-spellcheck', category: '工具与设置', label: settings.sourceSpellcheck ? '关闭源码英文拼写检查' : '开启源码英文拼写检查', shortcut: '', icon: 'file-text', keywords: 'spellcheck 拼写检查 源码', run: () => { settings.sourceSpellcheck = !settings.sourceSpellcheck; applySettings(); toast(settings.sourceSpellcheck ? '已开启源码拼写检查' : '已关闭源码拼写检查'); } },
    { id: 'cmd:read-aloud', category: '工具与设置', label: '语音朗读当前文档', shortcut: '', icon: 'volume-2', keywords: 'tts speech read aloud 朗读 语音', run: () => action('read-aloud') },
    { id: 'cmd:settings', category: '工具与设置', label: '打开阅读与排版设置', shortcut: '', icon: 'settings-2', keywords: 'settings theme font 外观 主题 字体 设置', run: () => action('settings') },
    { id: 'cmd:shortcuts', category: '工具与设置', label: '自定义键盘快捷键…', shortcut: '', icon: 'terminal', keywords: 'shortcuts keybindings 快捷键', run: () => action('shortcuts') },
    { id: 'cmd:history', category: '工具与设置', label: '最近打开文档历史记录', shortcut: '', icon: 'history', keywords: 'recent history 历史记录 最近打开', run: () => action('open-history') },
    { id: 'cmd:toggle-bookmark', category: '阅读与标记', label: findBookmarkNearSelection() ? '移除当前行页内书签' : '在当前位置添加页内书签', shortcut: scMap['toggle-bookmark'] || 'Ctrl+Alt+B', icon: 'bookmark', keywords: 'bookmark mark 添加 移除 页内书签 书签 阅读定位', run: () => action('toggle-bookmark') },
    { id: 'cmd:highlight-nav-next', category: '阅读与标记', label: '跳至下一处阅读高亮或页内书签', shortcut: 'Alt+]', icon: 'chevron-down', keywords: 'highlight next 下一处 高亮 批注 书签 导航', run: () => action('highlight-nav-next') },
    { id: 'cmd:highlight-nav-prev', category: '阅读与标记', label: '跳至上一处阅读高亮或页内书签', shortcut: 'Alt+[', icon: 'chevron-up', keywords: 'highlight prev 上一处 高亮 批注 书签 导航', run: () => action('highlight-nav-prev') },
    { id: 'cmd:open-workspace-marks', category: '阅读与标记', label: '打开跨文档高亮与批注汇总中心', shortcut: '', icon: 'highlighter', keywords: 'workspace highlights notes hub 跨文档 工作区 高亮 批注 读书笔记 汇总', run: () => action('open-workspace-marks') },
    { id: 'cmd:copy-workspace-highlights', category: '阅读与标记', label: '复制工作区跨文档高亮与批注读书笔记 (Markdown)', shortcut: '', icon: 'copy', keywords: 'workspace copy highlights markdown 跨文档 复制 读书笔记 摘录', run: () => action('copy-workspace-highlights-markdown') },
    { id: 'cmd:jump-back', category: '阅读与标记', label: '后退到文档内跳转前位置', shortcut: 'Alt+←', icon: 'chevron-left', keywords: 'jump back history 后退 返回 跳转前 位置', run: () => action('jump-back') },
    { id: 'cmd:jump-forward', category: '阅读与标记', label: '前进到文档内跳转后位置', shortcut: 'Alt+→', icon: 'chevron-right', keywords: 'jump forward history 前进 跳转后 位置', run: () => action('jump-forward') },
    { id: 'cmd:copy-highlights', category: '阅读与标记', label: '复制全部高亮标记为 Markdown 章节摘录', shortcut: '', icon: 'highlighter', keywords: 'highlights excerpts copy markdown 高亮 标记 摘录 复制 引用', run: () => action('copy-highlights-markdown') },
    { id: 'cmd:about', category: '工具与设置', label: '关于 Inklet 墨点与检查更新', shortcut: scMap['about'] || 'F1', icon: 'info', keywords: 'about version update 关于 版本 检查更新', run: () => action('about') },
  ];

  if (mountedFolderState.rootPath) {
    items.splice(3, 0,
      { id: 'cmd:folder-new-file', category: '文件与目录', label: `在「${mountedFolderState.rootName}」中新建文档…`, shortcut: '', icon: 'file-plus-2', keywords: 'folder new markdown 在文件夹中新建文档', run: () => promptCreateFolderEntry(mountedFolderState.rootPath, 'file') },
      { id: 'cmd:folder-refresh', category: '文件与目录', label: '刷新文件夹目录树', shortcut: '', icon: 'refresh-cw', keywords: 'folder refresh reload 刷新目录', run: () => refreshAllExpandedFolderDirectories() }
    );
  }

  const headings = outlineOf(richEditor.parsed);
  headings.forEach((h, idx) => {
    items.push({
      id: `heading:${idx}:${h.from}`,
      category: '大纲跳转',
      label: `H${h.level} · ${h.text || '（无标题）'}`,
      shortcut: '跳转',
      icon: 'book-open',
      keywords: `# @ heading outline 章节 标题 ${h.text || ''}`,
      isHeading: true,
      run: () => {
        if (settings.rich) richEditor.navigateHeading(headingIntent(headings, idx));
        else reveal(h.from, h.from);
      },
    });
  });

  ensureBookmarksLoadedForDocument().forEach((bm, idx) => {
    items.push({
      id: `bookmark:${idx}:${bm.id}`,
      category: '标记跳转',
      label: `[书签 L${bm.line || 1}] ${bm.label || '阅读书签'}`,
      shortcut: '书签',
      icon: 'bookmark',
      keywords: `@ bookmark 书签 页内书签 L${bm.line || 1} ${bm.label || ''}`,
      run: () => reveal(bm.from, bm.from),
    });
  });

  (documentSession.highlights || []).forEach((mark, idx) => {
    const rawSnippet = documentSession.source.slice(mark.from, mark.to).replace(/\s+/g, ' ').trim();
    if (!rawSnippet) return;
    const snippet = rawSnippet.length > 48 ? rawSnippet.slice(0, 48) + '…' : rawSnippet;
    const colorLabel = swatchNames[mark.color] || '高亮';
    items.push({
      id: `mark:${idx}:${mark.from}`,
      category: '标记跳转',
      label: `[${colorLabel}] ${snippet}`,
      shortcut: '定位',
      icon: 'highlighter',
      keywords: `@ highlight mark 标记 高亮 ${colorLabel} ${rawSnippet}`,
      run: () => reveal(mark.from, mark.to),
    });
  });

  return items;
}

function renderCommandPaletteList() {
  const input = find('#command-palette-input');
  const listEl = find('#command-palette-list');
  const countEl = find('#command-palette-count');
  if (!input || !listEl) return;

  const catalog = buildCommandPaletteCatalog();
  commandPaletteCurrentItems = rankCommandPaletteItems(catalog, input.value, recentCommandPaletteIds);
  if (commandPaletteActiveIndex >= commandPaletteCurrentItems.length) {
    commandPaletteActiveIndex = 0;
  }
  countEl.textContent = `${commandPaletteCurrentItems.length} 项`;
  listEl.replaceChildren();

  if (!commandPaletteCurrentItems.length) {
    const empty = document.createElement('div');
    empty.className = 'command-palette-empty';
    empty.textContent = '未找到匹配的命令或章节标题';
    listEl.append(empty);
    return;
  }

  commandPaletteCurrentItems.slice(0, 60).forEach((item, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'command-palette-item' + (idx === commandPaletteActiveIndex ? ' active' : '');
    btn.setAttribute('role', 'option');
    btn.setAttribute('aria-selected', String(idx === commandPaletteActiveIndex));
    btn.dataset.paletteIndex = String(idx);
    btn.dataset.paletteId = item.id;
    btn.innerHTML = `
      <span class="command-palette-item-icon">${icon(item.icon || 'terminal')}</span>
      <span class="command-palette-item-main">
        <span class="command-palette-item-cat"></span>
        <span class="command-palette-item-label"></span>
      </span>
      ${item.shortcut ? `<kbd class="command-palette-item-kbd"></kbd>` : ''}
    `;
    btn.querySelector('.command-palette-item-cat').textContent = item.category;
    btn.querySelector('.command-palette-item-label').textContent = item.label;
    if (item.shortcut) btn.querySelector('.command-palette-item-kbd').textContent = item.shortcut;
    listEl.append(btn);
  });
  createIcons({ icons: iconSet, nameAttr: 'data-lucide', attrs: { 'stroke-width': 1.7 } });
  listEl.querySelector('.command-palette-item.active')?.scrollIntoView({ block: 'nearest' });
}

function openCommandPalette(initialQuery = '') {
  const dialog = find('#command-palette-dialog');
  const input = find('#command-palette-input');
  if (!dialog || !input) return;
  closeWordStatsPopover();
  closeFolderContextMenu();
  for (const openDlg of document.querySelectorAll('dialog[open]')) {
    if (openDlg !== dialog) openDlg.close();
  }
  input.value = initialQuery;
  commandPaletteActiveIndex = 0;
  renderCommandPaletteList();
  if (!dialog.open) dialog.showModal();
  input.focus();
  if (initialQuery) input.setSelectionRange(initialQuery.length, initialQuery.length);
}

function executeCommandPaletteItem(index = commandPaletteActiveIndex) {
  const item = commandPaletteCurrentItems[index];
  if (!item) return;
  const dialog = find('#command-palette-dialog');
  if (dialog?.open) dialog.close();
  if (!item.isHeading) {
    recentCommandPaletteIds = [item.id, ...recentCommandPaletteIds.filter(id => id !== item.id)].slice(0, 8);
    try { localStorage.setItem('inklet:recent-commands', JSON.stringify(recentCommandPaletteIds)); } catch {}
  }
  Promise.resolve(item.run?.()).catch(showError);
}

function renderWordStatsPopover() {
  const pop = find('#word-stats-popover');
  if (!pop || pop.hidden) return;
  flushWordCount();
  const stats = detailedDocumentStatistics(documentSession.source, richEditor.parsed?.doc, selection);
  const banner = find('#word-stats-selection-banner');
  if (stats.selection) {
    banner.hidden = false;
    banner.textContent = `当前选中：${stats.selection.total.toLocaleString()} 字（汉字 ${stats.selection.han.toLocaleString()} · 英文词 ${stats.selection.englishWords.toLocaleString()} · 含空格字符 ${stats.selection.charsWithSpaces.toLocaleString()}）`;
  } else {
    banner.hidden = true;
    banner.textContent = '';
  }
  const metrics = [
    ['总字数', `${stats.total.toLocaleString()} 字`],
    ['预计阅读', stats.readingMinutes === 0 ? '0 分钟' : `约 ${stats.readingMinutes} 分钟`],
    ['中文字符', stats.han.toLocaleString()],
    ['英文单词', stats.englishWords.toLocaleString()],
    ['西文字母 / 数字', `${stats.letters.toLocaleString()} / ${stats.numbers.toLocaleString()}`],
    ['预计朗读', stats.speakingMinutes === 0 ? '0 分钟' : `约 ${stats.speakingMinutes} 分钟`],
    ['字符（不计空白）', stats.charsWithoutSpaces.toLocaleString()],
    ['字符（含空白）', stats.charsWithSpaces.toLocaleString()],
    ['自然段落 / 行数', `${stats.paragraphs.toLocaleString()} 段 / ${stats.lines.toLocaleString()} 行`],
    ['章节标题 / 表格', `${stats.headings.toLocaleString()} 节 / ${stats.tables.toLocaleString()} 表`],
  ];
  const grid = find('#word-stats-grid');
  grid.innerHTML = metrics.map(([k, v]) => `<div class="word-stats-cell"><span class="word-stats-label">${k}</span><strong class="word-stats-value">${v}</strong></div>`).join('');
  find('#word-stats-footer').textContent = '按中文 350 字/分钟默读、200 字/分钟演讲估算';
}

function closeWordStatsPopover() {
  const pop = find('#word-stats-popover');
  const trigger = find('#word-count');
  if (pop && !pop.hidden) {
    pop.hidden = true;
    trigger?.setAttribute('aria-expanded', 'false');
  }
}

function openWordStatsPopover(forceOpen = null) {
  const pop = find('#word-stats-popover');
  const trigger = find('#word-count');
  if (!pop || !trigger) return;
  const shouldOpen = forceOpen !== null ? forceOpen : pop.hidden;
  if (!shouldOpen) {
    closeWordStatsPopover();
    return;
  }
  pop.hidden = false;
  trigger.setAttribute('aria-expanded', 'true');
  renderWordStatsPopover();
}

let highlightIndexFilterColor = 'all';
let highlightIndexSearchQuery = '';
let activeNoteEditingMarkKey = '';
let activeBookmarkEditingId = '';

function markKey(mark) {
  return `${mark.from}:${mark.to}`;
}

function matchesHighlightSearch(mark, query, source = documentSession.source) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return true;
  const snippet = String(source || '').slice(mark.from, mark.to).toLowerCase();
  const note = String(mark.note || '').toLowerCase();
  const colorName = String(swatchNames[mark.color] || '').toLowerCase();
  return snippet.includes(q) || note.includes(q) || colorName.includes(q);
}

function matchesBookmarkSearch(bm, query, headings = []) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return true;
  const label = String(bm.label || '').toLowerCase();
  const lineStr = `l${bm.line || 1}`;
  const parentHeading = findParentHeadingForOffset(headings, bm.from);
  const headingText = String(parentHeading?.text || '').toLowerCase();
  return label.includes(q) || lineStr.includes(q) || headingText.includes(q);
}

function navigateHighlightStep(direction = 1) {
  const marks = documentSession.highlights || [];
  const bookmarks = ensureBookmarksLoadedForDocument();
  const candidates = [];
  for (const m of marks) {
    if (highlightIndexFilterColor !== 'all' && m.color !== highlightIndexFilterColor) continue;
    if (!matchesHighlightSearch(m, highlightIndexSearchQuery)) continue;
    candidates.push({ kind: 'highlight', from: m.from, to: m.to, color: m.color, note: m.note || '' });
  }
  if (highlightIndexFilterColor === 'all') {
    const headings = outlineOf(richEditor.parsed);
    for (const bm of bookmarks) {
      if (!matchesBookmarkSearch(bm, highlightIndexSearchQuery, headings)) continue;
      candidates.push({ kind: 'bookmark', from: bm.from, to: bm.from, label: bm.label || '阅读书签', line: bm.line || 1 });
    }
  }
  const stepped = stepHighlightNavigationIndex(candidates, selection.from, direction);
  if (!stepped || !stepped.item) {
    toast(marks.length || bookmarks.length ? '当前筛选下无匹配的高亮或书签' : '当前文档尚无阅读高亮或页内书签', true);
    return null;
  }
  const item = stepped.item;
  reveal(item.from, item.to);
  const desc = item.kind === 'bookmark'
    ? `书签 L${item.line}: ${item.label}`
    : `${swatchNames[item.color] || '高亮'}${item.note ? `（批注：${item.note}）` : ''}`;
  toast(`[${stepped.index + 1}/${stepped.total}] ${desc}`);
  return stepped;
}

function deleteHighlightRange(from, to) {
  if (!documentSession.paint(from, to, null, settings.opacity)) return;
  sourceEditor.refresh();
  richEditor.refresh();
  changed();
  updateNavigation();
  updateSelectionToolsState();
  if (!find('#highlight-index-popover')?.hidden) renderHighlightIndexPopover();
}

function saveHighlightNoteAt(from, to, noteText) {
  const cleanNote = String(noteText || '').trim();
  const changedOk = documentSession.setNote(from, to, cleanNote);
  activeNoteEditingMarkKey = '';
  if (!changedOk) {
    updateNavigation();
    if (!find('#highlight-index-popover')?.hidden) renderHighlightIndexPopover();
    return false;
  }
  sourceEditor.refresh();
  richEditor.refresh();
  changed();
  updateNavigation();
  updateSelectionToolsState();
  if (!find('#highlight-index-popover')?.hidden) renderHighlightIndexPopover();
  toast(cleanNote ? '已保存高亮审阅批注' : '已清除高亮批注');
  return true;
}

function applyBatchRecolorHighlights(targetColor) {
  if (!highlightColors[targetColor]) return false;
  const filterColor = highlightIndexFilterColor || 'all';
  if (!documentSession.batchRecolor(targetColor, filterColor, settings.opacity)) {
    toast('当前筛选范围已是该高亮颜色');
    return false;
  }
  if (filterColor !== 'all') {
    highlightIndexFilterColor = targetColor;
  }
  sourceEditor.refresh();
  richEditor.refresh();
  changed();
  updateNavigation();
  updateSelectionToolsState();
  if (!find('#highlight-index-popover')?.hidden) renderHighlightIndexPopover();
  toast(`已将${filterColor === 'all' ? '全部' : (swatchNames[filterColor] || '')}高亮统一换为${swatchNames[targetColor] || targetColor}`);
  return true;
}

function nudgeActiveHighlightBoundary(edge, delta) {
  const activeMark = documentSession.highlights.find(m => m.from < selection.to && m.to > selection.from)
    || documentSession.highlights.find(m => m.from <= selection.from && m.to >= selection.from);
  if (!activeMark) return false;
  const oldFrom = activeMark.from;
  const oldTo = activeMark.to;
  if (!documentSession.nudgeBoundary(oldFrom, oldTo, edge, delta)) return false;
  const updated = documentSession.highlights.find(m => (edge === 'start' ? m.to === oldTo : m.from === oldFrom))
    || documentSession.highlights.find(m => m.from <= oldFrom && m.to >= oldTo);
  if (updated) {
    selection = { from: updated.from, to: updated.to };
  }
  sourceEditor.refresh();
  richEditor.refresh();
  changed();
  updateNavigation();
  updateSelectionToolsState();
  if (!find('#highlight-index-popover')?.hidden) renderHighlightIndexPopover();
  return true;
}

async function copyHighlightsAsMarkdown(filterColor = null) {
  const allMarks = documentSession.highlights || [];
  const effectiveFilter = filterColor ?? (!find('#highlight-index-popover')?.hidden ? highlightIndexFilterColor : 'all');
  const marks = effectiveFilter && effectiveFilter !== 'all'
    ? allMarks.filter(m => m.color === effectiveFilter)
    : allMarks;
  if (!marks.length) {
    toast('当前筛选范围暂无可复制的高亮标记', true);
    return;
  }
  const headings = outlineOf(richEditor.parsed);
  const title = documentInfo.name || documentTitle() || '文档';
  const markdown = formatHighlightsAsMarkdown({
    source: documentSession.source,
    highlights: marks,
    title,
    headings,
    colorLabels: swatchNames,
  });
  if (!markdown) {
    toast('当前文档暂无有效高亮摘录', true);
    return;
  }
  window.__lastCopiedHighlightsMarkdown = markdown;
  try {
    await navigator.clipboard?.writeText?.(markdown);
  } catch {}
  const filterPrefix = effectiveFilter && effectiveFilter !== 'all' ? `${swatchNames[effectiveFilter] || ''}筛选下 ` : '';
  toast(`已按章节复制 ${filterPrefix}${marks.length} 处高亮与批注摘录（Markdown）`);
}

function createMarkRowElement(mark, context = 'sidebar') {
  const key = markKey(mark);
  const wrap = document.createElement('div');
  wrap.className = 'mark-entry';
  wrap.dataset.markFrom = String(mark.from);
  wrap.dataset.markTo = String(mark.to);
  const row = document.createElement('div');
  row.className = 'mark-row';
  const jumpBtn = document.createElement('button');
  jumpBtn.type = 'button';
  jumpBtn.className = 'mark-item';
  jumpBtn.style.borderLeftColor = highlightColors[mark.color] || highlightColors.yellow;
  const snippet = documentSession.source.slice(mark.from, mark.to).replace(/\s+/g, ' ').trim();
  const textSpan = document.createElement('span');
  textSpan.className = 'mark-snippet-text';
  textSpan.textContent = snippet.slice(0, 120) || '（空白选区）';
  jumpBtn.append(textSpan);
  if (typeof mark.note === 'string' && mark.note.trim()) {
    const noteSub = document.createElement('span');
    noteSub.className = 'mark-note-preview';
    noteSub.textContent = `批注：${mark.note.trim()}`;
    jumpBtn.append(noteSub);
  }
  jumpBtn.title = `${swatchNames[mark.color] || '高亮'}${mark.note ? ` · 批注：${mark.note}` : ''} · 点击定位`;
  jumpBtn.addEventListener('click', () => {
    reveal(mark.from, mark.to);
  });
  const noteBtn = document.createElement('button');
  noteBtn.type = 'button';
  noteBtn.className = mark.note ? 'mark-note-btn has-note' : 'mark-note-btn';
  noteBtn.title = mark.note ? '编辑审阅批注' : '添加审阅批注';
  noteBtn.setAttribute('aria-label', mark.note ? '编辑审阅批注' : '添加审阅批注');
  noteBtn.innerHTML = icon('pencil');
  noteBtn.addEventListener('click', event => {
    event.stopPropagation();
    const targetKey = `${context}:${key}`;
    activeNoteEditingMarkKey = activeNoteEditingMarkKey === targetKey ? '' : targetKey;
    updateNavigation();
    if (!find('#highlight-index-popover')?.hidden) renderHighlightIndexPopover();
  });
  const delBtn = document.createElement('button');
  delBtn.type = 'button';
  delBtn.className = 'mark-delete-btn';
  delBtn.title = '移除此高亮标记';
  delBtn.setAttribute('aria-label', '移除此高亮标记');
  delBtn.innerHTML = icon('x');
  delBtn.addEventListener('click', event => {
    event.stopPropagation();
    deleteHighlightRange(mark.from, mark.to);
  });
  row.append(jumpBtn, noteBtn, delBtn);
  wrap.append(row);
  if (activeNoteEditingMarkKey === `${context}:${key}`) {
    const form = document.createElement('form');
    form.className = 'mark-note-form';
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'mark-note-input';
    input.value = mark.note || '';
    input.placeholder = '输入审阅批注（Enter 保存，留空清除）…';
    input.setAttribute('aria-label', '高亮批注内容');
    const saveBtn = document.createElement('button');
    saveBtn.type = 'submit';
    saveBtn.className = 'small-command primary-command mark-note-save-btn';
    saveBtn.textContent = '保存';
    saveBtn.addEventListener('click', ev => ev.stopPropagation());
    input.addEventListener('click', ev => ev.stopPropagation());
    form.append(input, saveBtn);
    form.addEventListener('submit', ev => {
      ev.preventDefault();
      ev.stopPropagation();
      saveHighlightNoteAt(mark.from, mark.to, input.value);
    });
    wrap.append(form);
    requestAnimationFrame(() => input.focus());
  }
  return wrap;
}

function createBookmarkRowElement(bm, context = 'sidebar', headings = []) {
  const wrap = document.createElement('div');
  wrap.className = 'mark-entry bookmark-entry';
  wrap.dataset.bookmarkId = bm.id;
  const row = document.createElement('div');
  row.className = 'mark-row bookmark-row';
  row.dataset.bookmarkId = bm.id;
  const jumpBtn = document.createElement('button');
  jumpBtn.type = 'button';
  jumpBtn.className = 'mark-item bookmark-item';
  jumpBtn.dataset.bookmarkFrom = String(bm.from);
  const badge = document.createElement('span');
  badge.className = 'bookmark-line-badge';
  badge.textContent = `L${bm.line || 1}`;
  jumpBtn.append(badge);
  const parentHeading = findParentHeadingForOffset(headings, bm.from);
  if (parentHeading?.text) {
    const chapBadge = document.createElement('span');
    chapBadge.className = 'bookmark-chapter-badge';
    chapBadge.textContent = parentHeading.text.slice(0, 18);
    chapBadge.title = `所属章节：${parentHeading.text}`;
    jumpBtn.append(chapBadge);
  }
  const textSpan = document.createElement('span');
  textSpan.className = 'bookmark-label-text';
  textSpan.textContent = bm.label || '阅读书签';
  jumpBtn.append(textSpan);
  jumpBtn.title = `页内书签 · 第 ${bm.line || 1} 行${parentHeading?.text ? `（${parentHeading.text}）` : ''}：${bm.label || '阅读书签'}`;
  jumpBtn.addEventListener('click', () => reveal(bm.from, bm.from));
  const editBtn = document.createElement('button');
  editBtn.type = 'button';
  editBtn.className = 'mark-note-btn bookmark-edit-btn';
  editBtn.title = '重命名书签备注';
  editBtn.setAttribute('aria-label', '重命名书签备注');
  editBtn.innerHTML = icon('pencil');
  const editKey = `${context}:${bm.id}`;
  editBtn.addEventListener('click', event => {
    event.stopPropagation();
    activeBookmarkEditingId = activeBookmarkEditingId === editKey ? '' : editKey;
    updateNavigation();
    if (!find('#highlight-index-popover')?.hidden) renderHighlightIndexPopover();
  });
  const delBtn = document.createElement('button');
  delBtn.type = 'button';
  delBtn.className = 'mark-delete-btn';
  delBtn.title = '移除此页内书签';
  delBtn.setAttribute('aria-label', '移除此页内书签');
  delBtn.innerHTML = icon('x');
  delBtn.addEventListener('click', event => {
    event.stopPropagation();
    removeBookmarkById(bm.id);
  });
  row.append(jumpBtn, editBtn, delBtn);
  wrap.append(row);
  if (activeBookmarkEditingId === editKey) {
    const form = document.createElement('form');
    form.className = 'mark-note-form bookmark-edit-form';
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'mark-note-input bookmark-edit-input';
    input.value = bm.label || '';
    input.placeholder = '输入书签自定义名称或备注（Enter 保存）…';
    input.setAttribute('aria-label', '书签备注名称');
    const saveBtn = document.createElement('button');
    saveBtn.type = 'submit';
    saveBtn.className = 'small-command primary-command mark-note-save-btn';
    saveBtn.textContent = '保存';
    saveBtn.addEventListener('click', ev => ev.stopPropagation());
    input.addEventListener('click', ev => ev.stopPropagation());
    form.append(input, saveBtn);
    form.addEventListener('submit', ev => {
      ev.preventDefault();
      ev.stopPropagation();
      editBookmarkLabelById(bm.id, input.value);
    });
    wrap.append(form);
    requestAnimationFrame(() => {
      input.focus();
      input.select();
    });
  }
  return wrap;
}

function renderHighlightIndexPopover() {
  const pop = find('#highlight-index-popover');
  if (!pop || pop.hidden) return;
  const listEl = find('#highlight-index-list');
  const countEl = find('#highlight-index-count');
  const copyBtn = find('#highlight-copy-excerpts-btn');
  const toolbarEl = find('#highlight-index-toolbar');
  const filterPillsEl = find('#highlight-filter-pills');
  const batchRecolorEl = find('#highlight-batch-recolor');
  const searchInput = find('#highlight-index-search');
  const searchRow = find('#highlight-index-search-row');
  const marks = documentSession.highlights || [];
  const bookmarks = ensureBookmarksLoadedForDocument();
  const headings = outlineOf(richEditor.parsed);
  if (searchInput && searchInput.value !== highlightIndexSearchQuery && document.activeElement !== searchInput) {
    searchInput.value = highlightIndexSearchQuery;
  }
  if (searchRow) {
    searchRow.hidden = marks.length === 0 && bookmarks.length === 0;
  }
  if (highlightIndexFilterColor !== 'all' && !marks.some(m => m.color === highlightIndexFilterColor)) {
    highlightIndexFilterColor = 'all';
  }
  const colorFilteredMarks = highlightIndexFilterColor === 'all'
    ? marks
    : marks.filter(m => m.color === highlightIndexFilterColor);
  const filteredMarks = colorFilteredMarks.filter(m => matchesHighlightSearch(m, highlightIndexSearchQuery));
  const filteredBookmarks = highlightIndexFilterColor === 'all'
    ? bookmarks.filter(bm => matchesBookmarkSearch(bm, highlightIndexSearchQuery, headings))
    : [];
  if (countEl) countEl.textContent = String(marks.length + bookmarks.length);
  if (copyBtn) {
    copyBtn.hidden = filteredMarks.length === 0;
    const span = copyBtn.querySelector('span');
    if (span) span.textContent = (highlightIndexFilterColor === 'all' && !highlightIndexSearchQuery.trim()) ? '复制摘录' : `复制筛选 (${filteredMarks.length})`;
  }
  if (toolbarEl && filterPillsEl && batchRecolorEl) {
    toolbarEl.hidden = marks.length === 0;
    filterPillsEl.replaceChildren();
    batchRecolorEl.replaceChildren();
    if (marks.length > 0) {
      const allBtn = document.createElement('button');
      allBtn.type = 'button';
      allBtn.className = highlightIndexFilterColor === 'all' ? 'highlight-filter-pill active' : 'highlight-filter-pill';
      allBtn.dataset.highlightFilter = 'all';
      allBtn.setAttribute('aria-pressed', String(highlightIndexFilterColor === 'all'));
      allBtn.textContent = `全部 (${marks.length})`;
      allBtn.addEventListener('click', event => {
        event.stopPropagation();
        highlightIndexFilterColor = 'all';
        renderHighlightIndexPopover();
      });
      filterPillsEl.append(allBtn);
      for (const [colorKey, colorHex] of Object.entries(highlightColors)) {
        const count = marks.filter(m => m.color === colorKey).length;
        const pill = document.createElement('button');
        pill.type = 'button';
        pill.className = highlightIndexFilterColor === colorKey ? 'highlight-filter-pill active' : 'highlight-filter-pill';
        pill.dataset.highlightFilter = colorKey;
        pill.disabled = count === 0;
        pill.setAttribute('aria-pressed', String(highlightIndexFilterColor === colorKey));
        pill.title = `${swatchNames[colorKey]}高亮筛选（${count} 处）`;
        const dot = document.createElement('span');
        dot.className = 'highlight-filter-dot';
        dot.style.background = colorHex;
        const txt = document.createElement('span');
        txt.textContent = `${swatchNames[colorKey]} ${count}`;
        pill.append(dot, txt);
        pill.addEventListener('click', event => {
          event.stopPropagation();
          highlightIndexFilterColor = highlightIndexFilterColor === colorKey ? 'all' : colorKey;
          renderHighlightIndexPopover();
        });
        filterPillsEl.append(pill);
      }
      const recolorLabel = document.createElement('span');
      recolorLabel.className = 'highlight-recolor-label';
      recolorLabel.textContent = highlightIndexFilterColor === 'all' ? '批量换色：' : '筛选换色：';
      batchRecolorEl.append(recolorLabel);
      for (const [colorKey, colorHex] of Object.entries(highlightColors)) {
        const swatchBtn = document.createElement('button');
        swatchBtn.type = 'button';
        swatchBtn.className = 'highlight-recolor-swatch';
        swatchBtn.dataset.batchRecolor = colorKey;
        swatchBtn.style.setProperty('--swatch', colorHex);
        swatchBtn.title = `将${highlightIndexFilterColor === 'all' ? '全部' : swatchNames[highlightIndexFilterColor]}高亮统一换为${swatchNames[colorKey]}`;
        swatchBtn.setAttribute('aria-label', `批量换为${swatchNames[colorKey]}`);
        swatchBtn.addEventListener('click', event => {
          event.stopPropagation();
          applyBatchRecolorHighlights(colorKey);
        });
        batchRecolorEl.append(swatchBtn);
      }
    }
  }
  listEl.replaceChildren();
  if (!marks.length && !bookmarks.length) {
    const empty = document.createElement('p');
    empty.className = 'highlight-index-empty';
    empty.textContent = '当前文档暂无阅读高亮或页内书签。选中文字可添加荧光高亮，按 Ctrl+Alt+B 可添加页内书签。';
    listEl.append(empty);
    return;
  }
  if (!filteredMarks.length && !filteredBookmarks.length) {
    const empty = document.createElement('p');
    empty.className = 'highlight-index-empty';
    empty.textContent = '未找到匹配的摘录文字、审阅批注或书签。';
    listEl.append(empty);
    return;
  }
  for (const bm of filteredBookmarks) {
    listEl.append(createBookmarkRowElement(bm, 'popover', headings));
  }
  for (const mark of filteredMarks) {
    listEl.append(createMarkRowElement(mark, 'popover'));
  }
  createIcons({ icons: iconSet, nameAttr: 'data-lucide', attrs: { 'stroke-width': 1.8 }, root: listEl });
}

function closeHighlightIndexPopover() {
  const pop = find('#highlight-index-popover');
  const trigger = find('#highlight-index-trigger');
  if (pop && !pop.hidden) {
    pop.hidden = true;
    trigger?.setAttribute('aria-expanded', 'false');
    trigger?.classList.remove('active');
  }
}

function openHighlightIndexPopover(forceOpen = null) {
  const pop = find('#highlight-index-popover');
  const trigger = find('#highlight-index-trigger');
  if (!pop || !trigger) return;
  const shouldOpen = forceOpen !== null ? forceOpen : pop.hidden;
  if (!shouldOpen) {
    closeHighlightIndexPopover();
    return;
  }
  closeWordStatsPopover();
  pop.hidden = false;
  trigger.setAttribute('aria-expanded', 'true');
  trigger.classList.add('active');
  renderHighlightIndexPopover();
}

let readingProgressFrame = null;
function updateReadingProgressBar() {
  readingProgressFrame = null;
  const bar = find('#reading-progress-bar');
  if (!bar) return;
  if (settings.showReadingProgress === false) {
    bar.hidden = true;
    return;
  }
  bar.hidden = false;
  const scroller = (settings.rich && (activePane === 'rich' || !settings.source))
    ? find('#rich-editor')
    : sourceEditor?.view?.scrollDOM;
  if (!scroller) return;
  const maxScroll = scroller.scrollHeight - scroller.clientHeight;
  const ratio = maxScroll > 4 ? Math.max(0, Math.min(1, scroller.scrollTop / maxScroll)) : 0;
  bar.style.setProperty('--reading-progress', ratio.toFixed(4));
}

function scheduleReadingProgressUpdate() {
  if (readingProgressFrame !== null) return;
  readingProgressFrame = requestAnimationFrame(updateReadingProgressBar);
}

function setNavigationTab(tab) {
  navigationTab = tab;
  for (const button of document.querySelectorAll('[data-tab]')) { const selected = button.dataset.tab === tab; button.classList.toggle('active', selected); button.setAttribute('aria-selected', String(selected)); }
  find('#workspace-panel').hidden = tab !== 'workspace';
  find('#active-file-label').hidden = true;
  find('#outline-filter-bar').hidden = tab !== 'outline';
  find('#outline').hidden = tab !== 'outline';
  find('#marks-list').hidden = tab !== 'marks';
  if (tab === 'workspace') renderWorkspace(); else updateNavigation();
}

async function switchDocument(id, internal = false) {
  if (incomingTransfer || (!internal && (detaching || draggingFile))) return false;
  if (id === recoveryDocumentId) return true;
  if (composing || workspaceBusy || saving || externalRefreshBusy || imageImportBusy) { pendingDocumentId = id; return false; }
  if ((!internal && closingWorkspace) || exportController || document.querySelector('dialog[open]')) { toast('请先完成当前操作，再切换文件。'); return false; }
  workspaceBusy = true;
  find('#workspace').inert = true;
  find('#workspace').setAttribute('aria-busy', 'true');
  try {
    speechController.stop();
    richEditor.flush();
    await readingTracker.flush().catch(() => {});
    captureDocumentState();
    document.activeElement?.blur();
    if (!workspace.active?.pinned) await recoveryWriter?.flush();
    clearTimeout(searchTimer); cancelScheduledOutline(); cancelScheduledWordCount(); clearTimeout(externalTimer); clearTimeout(window.selectionTimer); clearTimeout(statusTimer);
    scrollSync.reset();
    const previous = workspace.active;
    if (previous && documentSession.source.length <= 128 * 1024) previous.rendered = richEditor.parsed;
    recoveryWriter?.reset();
    const entry = await workspace.activate(id);
    const hasReadingView = !!entry.state.view;
    recoveryDocumentId = id;
    selectDocument(id);
    documentSession = entry.state.session; documentInfo = entry.state.info; savedRevision = entry.state.savedRevision;
    selection = { ...entry.state.selection }; activePane = entry.state.view?.activePane || 'rich';
    jumpHistoryBack = Array.isArray(entry.state.jumpHistory?.back) ? [...entry.state.jumpHistory.back] : [];
    jumpHistoryForward = Array.isArray(entry.state.jumpHistory?.forward) ? [...entry.state.jumpHistory.forward] : [];
    outlineStateLoadedKey = '';
    lastOutlineStructureKey = null;
    bookmarksLoadedKey = '';
    updateJumpHistoryButtons();
    externalSnapshot = null; externalPreviewSnapshot = null; externalRetry = 0; externalRefreshQueued = false;
    find('#external-change').hidden = true;
    find('#image-access').hidden = true;
    richEditor.pending = undefined;
    results = []; paintedResults = []; totalResults = 0; selectedResult = -1; searchCursor = null; pendingSearchStep = 0; resultsRevision = -1; searchId++; searchGroups = [];
    sourceEditor.setText(documentSession.source);
    richEditor.load(documentSession.source, entry.rendered);
    for (const candidate of workspace.entries.values()) if (!candidate.state || candidate.id === id) candidate.rendered = null;
    const cached = [...workspace.entries.values()].filter(candidate => candidate.rendered).sort((first, second) => second.used - first.used);
    for (const candidate of cached.slice(1)) candidate.rendered = null;
    find('#search-input').value = entry.state.search?.query || '';
    if (find('#replace-input')) find('#replace-input').value = entry.state.search?.replacement || '';
    searchWorker?.postMessage({ type: 'document', source: documentSession.source, revision: documentSession.revision });
    sourceEditor.view.dispatch({ selection: { anchor: Math.min(selection.from, documentSession.source.length), head: Math.min(selection.to, documentSession.source.length) } });
    if (selection.from > 0 || selection.to > 0) {
      richEditor.reveal(selection.from, selection.to, true, false);
    }
    const view = entry.state.view;
    sourceEditor.view.scrollDOM.scrollTop = view?.sourceTop || 0;
    find('#rich-editor').scrollTop = view?.richTop || 0;
    requestAnimationFrame(() => {
      if (recoveryDocumentId !== id) return;
      sourceEditor.view.scrollDOM.scrollTop = view?.sourceTop || 0;
      find('#rich-editor').scrollTop = view?.richTop || 0;
      scrollSync.refresh();
    });
    find('#selection-tools').hidden = true; find('#table-tools').hidden = true;
    updateStatus(); updateNavigation(); renderWorkspace(); invalidateSearch();
    if (!find('#search-panel').hidden) scheduleSearch();
    if (dirty()) recoveryWriter?.schedule();
    if (desktop && documentInfo.path) queueExternalRefresh();
    if (desktop && workspaceEnabled && previous) await call('releaseDocument', { documentId: previous.id });
    await initializeReadingPosition(!hasReadingView);
    return true;
  } catch (error) { showError(error); return false; }
  finally {
    workspaceBusy = false; find('#workspace').inert = closingWorkspace; find('#workspace').removeAttribute('aria-busy');
    resumeDocumentSwitch();
  }
}

function resumeDocumentSwitch() {
  if (!pendingDocumentId || incomingTransfer || detaching || draggingFile || workspaceBusy || composing || saving || externalRefreshBusy || imageImportBusy || closingWorkspace) return;
  const id = pendingDocumentId; pendingDocumentId = null;
  if (workspace.entries.has(id)) queueMicrotask(() => switchDocument(id));
}

function releaseTransfer(message) {
  detaching = null;
  find('#app').inert = !!incomingTransfer;
  delete find('#app').dataset.windowTransfer;
  releaseWindowGate?.(); releaseWindowGate = null; windowGate = Promise.resolve();
  updateStatus(); renderWorkspace();
  if (dirty()) recoveryWriter?.schedule();
  if (message) toast(message, true);
  resumeDocumentSwitch();
}

async function detachDocument(id = recoveryDocumentId, dropPoint = null) {
  if (!multipleWindows || incomingTransfer || detaching || draggingFile || workspaceBusy || closingWorkspace || saving || composing || imageImportBusy || externalRefreshBusy || exportController || document.querySelector('dialog[open]')) return false;
  if (!workspace.entries.has(id) || !await switchDocument(id)) return false;
  const token = crypto.randomUUID().replaceAll('-', '');
  detaching = { token, id, preparing: true };
  windowGate = new Promise(resolve => { releaseWindowGate = resolve; });
  find('#app').inert = true;
  find('#app').dataset.windowTransfer = 'preparing';
  try {
    richEditor.flush(); captureDocumentState();
    await recoveryWriter?.flush();
    detaching.preparing = false;
    clearTimeout(statusTimer); clearTimeout(externalTimer); clearTimeout(searchTimer);
    recoveryWriter?.reset();
    const snapshot = workspace.snapshot(workspace.active);
    await call('detachDocument', { documentId: id, token, snapshot, dropPoint });
    return true;
  } catch (error) {
    await call('cancelDetach').catch(() => {});
    if (detaching?.token === token) releaseTransfer(error.message);
    return false;
  }
}

async function finishDetach(token) {
  if (!detaching || detaching.token !== token || detaching.committing) return;
  detaching.committing = true;
  let moved = false;
  try {
    const result = await call('commitDetach', { token });
    if (!result?.moved || result.documentId !== detaching.id) throw new Error('新窗口尚未接收文档，原文档已保留。');
    moved = true;
    clearTimeout(statusTimer); recoveryWriter?.reset();
    workspace.remove(detaching.id);
    let next = [...workspace.entries.values()].at(-1);
    if (!next) {
      const blank = await call('new', { placeholder: true });
      next = workspace.add(blank, createDocumentState(blank)); next.placeholder = true;
    }
    if (!await switchDocument(next.id, true)) throw new Error('文档已移到新窗口，原窗口切换未完成。');
    releaseTransfer();
  } catch (error) {
    if (!moved) await call('cancelDetach').catch(() => {});
    else {
      recoveryDocumentId = null; selectDocument(null); documentSession = new DocumentSession(); savedRevision = 0;
      documentInfo = { name: '未命名.md', path: null, hash: null };
      sourceEditor.setText(''); richEditor.load(''); updateNavigation();
    }
    releaseTransfer(error.message);
  }
}

async function addOpenedDocuments(data, restored = false) {
  if (!data) return false;
  const records = data.documents || [data];
  let selected;
  for (const record of records) {
    const id = record.id || crypto.randomUUID().replaceAll('-', '');
    const entry = workspace.add({ ...record, id }, typeof record.text === 'string' ? createDocumentState(record, restored || record.restored === true) : null);
    entry.placeholder = record.placeholder === true;
    selected = entry;
  }
  if (!selected) { if (data.warnings?.length) toast(data.warnings.join('\n'), true); return false; }
  const placeholder = workspace.active?.placeholder && !dirty() ? workspace.active : null;
  const switched = await switchDocument(selected.id, closingWorkspace);
  if (switched && placeholder && placeholder.id !== selected.id) {
    await call('closeDocuments', { ids: [placeholder.id], discard: false });
    workspace.remove(placeholder.id);
  }
  if (data.warnings?.length) toast(data.warnings.join('\n'), true);
  setNavigationTab('workspace');
  return switched;
}

function chooseClosingDocuments(entries) {
  return new Promise(resolve => {
    const list = find('#workspace-close-list'); list.replaceChildren();
    for (const entry of entries) {
      const row = document.createElement('label'); row.className = 'workspace-close-row';
      const name = document.createElement('span'); name.textContent = entry.info.name; name.title = entry.info.path || entry.info.name;
      const select = document.createElement('select'); select.dataset.closeDocument = entry.id; select.setAttribute('aria-label', entry.info.name + ' 的关闭处理');
      select.innerHTML = '<option value="save">保存</option><option value="discard">放弃修改</option>';
      row.append(name, select); list.append(row);
    }
    let result = null;
    workspaceCloseDialog.onclick = event => {
      const choice = event.target.closest('[data-close-choice]')?.dataset.closeChoice;
      if (!choice) return;
      if (choice !== 'cancel') result = new Map(entries.map(entry => [entry.id, choice === 'selected' ? list.querySelector(`[data-close-document="${entry.id}"]`).value : choice]));
      workspaceCloseDialog.close();
    };
    workspaceCloseDialog.addEventListener('close', () => { workspaceCloseDialog.onclick = null; resolve(result); }, { once: true });
    workspaceCloseDialog.showModal();
  });
}

async function saveWorkspace() {
  if (workspaceBusy || saving || closingWorkspace || composing) return;
  richEditor.flush(); captureDocumentState();
  const original = recoveryDocumentId;
  for (const entry of workspaceEntries().filter(entry => entry.state ? entry.state.savedRevision !== entry.state.session.revision : entry.dirty)) {
    if (!await switchDocument(entry.id) || !await save()) return;
  }
  await switchDocument(original);
}

async function closeDocuments(ids, exit = false) {
  if (incomingTransfer || detaching || draggingFile || workspaceBusy || saving || externalRefreshBusy || imageImportBusy || composing || closingWorkspace || document.querySelector('dialog[open]')) {
    if (exit) await call('cancelClose');
    toast('请先完成当前操作，再关闭文件。');
    return false;
  }
  richEditor.flush(); captureDocumentState();
  if (ids.includes(recoveryDocumentId) || exit) speechController.stop();
  closingWorkspace = true; find('#workspace').inert = true; document.activeElement?.blur();
  try {
    await readingTracker.flush().catch(() => {});
    const entries = ids.map(id => workspace.entries.get(id)).filter(Boolean);
    const modified = entries.filter(entry => entry.state ? entry.state.savedRevision !== entry.state.session.revision : entry.dirty);
    const choices = modified.length ? await chooseClosingDocuments(modified) : new Map();
    if (!choices) return false;
    for (const entry of modified) entry.pinned = choices.get(entry.id) === 'discard';
    for (const entry of modified) if (choices.get(entry.id) === 'save') {
      if (!await switchDocument(entry.id, true) || !await save()) return false;
    }
    const remaining = [...workspace.entries.values()].filter(entry => !ids.includes(entry.id));
    if (ids.includes(recoveryDocumentId) && !exit) {
      if (remaining.length) { if (!await switchDocument(remaining[remaining.length - 1].id, true)) return false; }
      else { if (!await addOpenedDocuments(await call('new', { placeholder: true }))) return false; }
    }
    if (exit) { await recoveryWriter?.flush().catch(() => {}); recoveryWriter?.reset(); }
    await call('closeDocuments', { ids, discard: modified.length > 0 });
    for (const id of ids) workspace.remove(id);
    readingTracker.forget(ids);
    if (workspace.entries.size <= 2) trimCodeHighlightCache(320, 4 * 1024 * 1024);
    else trimCodeHighlightCache();
    renderWorkspace();
    if (exit) await call('finishClose');
    return true;
  } catch (error) { showError(error); return false; }
  finally {
    for (const entry of workspace.entries.values()) entry.pinned = false;
    closingWorkspace = false; find('#workspace').inert = false;
    if (exit) await call('cancelClose').catch(() => {});
    resumeDocumentSwitch();
  }
}

function showError(error) { if (error?.name !== 'AbortError') toast(error.message || String(error), true); }
function toast(message, error = false) {
  const element = find('#toast');
  element.textContent = message;
  element.classList.toggle('error', error);
  element.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { element.hidden = true; }, error ? 7000 : 3000);
}
function dirty() { return savedRevision !== documentSession.revision; }
function annotationPayload() { return { version: 1, marks: [...serializeHighlights(documentSession.source, documentSession.highlights), ...documentSession.unresolved] }; }

function cancelScheduledWordCount() {
  if (wordCountIdleHandle !== null) {
    if (wordCountIdleKind === 'idle' && typeof cancelIdleCallback === 'function') {
      cancelIdleCallback(wordCountIdleHandle);
    } else {
      clearTimeout(wordCountIdleHandle);
    }
    wordCountIdleHandle = null;
    wordCountIdleKind = null;
  }
}

function applyWordCountNow(doc) {
  if (!doc) return;
  pendingWordCountDoc = null;
  const counts = wordStatistics(doc);
  find('#word-count').textContent = counts.total.toLocaleString() + ' 字';
  find('#word-count').title = `汉字 ${counts.han.toLocaleString()} · 字母 ${counts.letters.toLocaleString()} · 数字 ${counts.numbers.toLocaleString()}`;
  if (!find('#word-stats-popover')?.hidden) renderWordStatsPopover();
}

function flushWordCount() {
  cancelScheduledWordCount();
  if (richEditor?.pending !== undefined) {
    richEditor.flush();
  }
  if (pendingWordCountDoc) {
    applyWordCountNow(pendingWordCountDoc);
  }
}

function updateWordCount(doc, opts = null) {
  const isImmediate = Boolean(opts?.immediate) || documentSession.source.length < LARGE_DOC_IDLE_THRESHOLD;
  if (isImmediate) {
    cancelScheduledWordCount();
    applyWordCountNow(doc);
    return;
  }
  pendingWordCountDoc = doc;
  if (wordCountIdleHandle !== null) return;
  wordCountScheduleRuns++;
  const runIdle = () => {
    wordCountIdleHandle = null;
    wordCountIdleKind = null;
    if (pendingWordCountDoc) applyWordCountNow(pendingWordCountDoc);
  };
  if (typeof requestIdleCallback === 'function') {
    wordCountIdleKind = 'idle';
    wordCountIdleHandle = requestIdleCallback(runIdle, { timeout: 360 });
  } else {
    wordCountIdleKind = 'timeout';
    wordCountIdleHandle = setTimeout(runIdle, 180);
  }
}
let lastExternalSyncLabel = '';
function updateStatus() {
  find('#file-name').textContent = documentInfo.name;
  find('#sidebar-file').textContent = documentInfo.name;
  find('#dirty-dot').hidden = !dirty();
  if (dirty()) lastExternalSyncLabel = '';
  const recoveryLabels = { pending: '正在保护输入...', writing: '正在写入恢复日志...', protected: '恢复副本已落盘', error: '恢复保护失败' };
  find('#save-state').textContent = saving ? '正在保存...' : dirty() ? '未保存' + (desktop ? ' · ' + (recoveryLabels[recoveryState] || '等待恢复保护') : '') : documentInfo.path ? (lastExternalSyncLabel || '已保存到本地') : '本地草稿';
  find('#save-state').dataset.recovery = recoveryState;
  find('#selection-count').textContent = selection.to > selection.from ? '选中 ' + (selection.to - selection.from) : '';
  const line = sourceEditor.view.state.doc.lineAt(Math.min(selection.from, sourceEditor.view.state.doc.length));
  find('#line-info').textContent = `Ln ${line.number}, Col ${Math.max(1, selection.from - line.from + 1)}`;
  find('[data-action="undo"]').disabled = !documentSession.past.length;
  find('[data-action="redo"]').disabled = !documentSession.future.length;
  const emptyWatermark = find('#empty-doc-watermark');
  if (emptyWatermark) {
    emptyWatermark.hidden = Boolean(documentSession.source.length > 0 || richEditor.view?.composing);
  }
  document.title = (dirty() ? '* ' : '') + documentInfo.name + ' - Inklet 墨点';
  clearTimeout(statusTimer);
  if (workspace.active?.state) {
    const entry = workspace.active;
    const modified = dirty();
    const labelChanged = entry.info.name !== documentInfo.name || entry.info.path !== documentInfo.path;
    const placeholderChanged = entry.placeholder && (modified || documentInfo.path);
    const listChanged = labelChanged || placeholderChanged || entry.dirty !== modified || workspaceRenderedActiveId !== recoveryDocumentId;
    entry.state.session = documentSession; entry.state.savedRevision = savedRevision; entry.state.info = documentInfo;
    if (labelChanged) entry.info = { ...entry.info, ...documentInfo };
    entry.dirty = modified;
    if (placeholderChanged) entry.placeholder = false;
    if (listChanged) renderWorkspace();
  }
  const state = { documentId: recoveryDocumentId, dirty: dirty(), name: documentInfo.name, characters: documentSession.source.length };
  if (!incomingTransfer && !detaching) statusTimer = setTimeout(() => call('state', state).catch(() => {}), 50);
}
function cancelScheduledOutline() {
  clearTimeout(outlineTimer);
  outlineTimer = null;
  if (outlineIdleHandle !== null) {
    if (typeof cancelIdleCallback === 'function') cancelIdleCallback(outlineIdleHandle);
    outlineIdleHandle = null;
  }
}
function changed() {
  updateStatus();
  cancelScheduledOutline();
  const srcLen = documentSession.source.length;
  const navDelay = srcLen >= 100000 ? 320 : srcLen >= LARGE_DOC_IDLE_THRESHOLD ? 250 : 180;
  outlineTimer = setTimeout(() => {
    outlineTimer = null;
    if (srcLen >= LARGE_DOC_IDLE_THRESHOLD && typeof requestIdleCallback === 'function') {
      outlineIdleHandle = requestIdleCallback(() => {
        outlineIdleHandle = null;
        if (richEditor.pending !== undefined) richEditor.flush();
        updateNavigation();
      }, { timeout: 450 });
    } else {
      updateNavigation();
    }
  }, navDelay);
  if (!find('#search-panel').hidden && find('#search-input').value) scheduleSearch(true);
  if (find('#workspace-search-input')?.value?.trim()) scheduleWorkspaceSearch();
  recoveryWriter?.schedule();
}
const slashCommands = [
  { id: 'heading-1', label: '一级标题', desc: '大章节主标题 (#)', shortcut: 'h1', icon: 'heading-1', keywords: 'h1 heading1 一级标题 大标题 标题1' },
  { id: 'heading-2', label: '二级标题', desc: '核心模块分节标题 (##)', shortcut: 'h2', icon: 'heading-2', keywords: 'h2 heading2 二级标题 中标题 标题2' },
  { id: 'heading-3', label: '三级标题', desc: '子章节小标题 (###)', shortcut: 'h3', icon: 'heading-3', keywords: 'h3 heading3 三级标题 小标题 标题3' },
  { id: 'heading-4', label: '四级标题', desc: '细则条目四级标题 (####)', shortcut: 'h4', icon: 'heading-4', keywords: 'h4 heading4 四级标题 标题4' },
  { id: 'task-list', label: '任务列表', desc: '可交互勾选的待办事项 (- [ ])', shortcut: 'todo', icon: 'check', keywords: 'todo task checkbox 待办 任务 复选框 清单' },
  { id: 'bullet', label: '无序列表', desc: '圆点项目符号列表 (-)', shortcut: 'ul', icon: 'list', keywords: 'ul bullet list 无序列表 列表 项目符号' },
  { id: 'ordered', label: '有序列表', desc: '数字编号顺序列表 (1.)', shortcut: 'ol', icon: 'list-ordered', keywords: 'ol ordered number 有序列表 数字列表 编号' },
  { id: 'callout-note', label: '备注提示块', desc: '蓝色信息说明块 (> [!NOTE])', shortcut: 'note', icon: 'info', keywords: 'callout note info 提示块 备注 说明 信息' },
  { id: 'callout-tip', label: '技巧建议块', desc: '绿色最佳实践块 (> [!TIP])', shortcut: 'tip', icon: 'book-open', keywords: 'callout tip 技巧 建议 最佳实践 提示' },
  { id: 'callout-important', label: '重要高亮块', desc: '紫色核心要点块 (> [!IMPORTANT])', shortcut: 'important', icon: 'highlighter', keywords: 'callout important 重要 核心 重点 关键' },
  { id: 'callout-warning', label: '注意警示块', desc: '琥珀色风险提醒块 (> [!WARNING])', shortcut: 'warning', icon: 'info', keywords: 'callout warning 注意 警示 提醒 风险' },
  { id: 'callout-caution', label: '高危警告块', desc: '珊瑚红严重警告块 (> [!CAUTION])', shortcut: 'caution', icon: 'info', keywords: 'callout caution danger 警告 危险 严重 禁止' },
  { id: 'quote', label: '引用段落', desc: '引述或提示文本块 (>)', shortcut: 'quote', icon: 'quote', keywords: 'quote blockquote 引用 引言' },
  { id: 'table', label: '数据表格', desc: '快速插入 3×2 Markdown 表格', shortcut: 'table', icon: 'table-2', keywords: 'table grid 表格 数据表 三列表格' },
  { id: 'code-block', label: '代码块', desc: '带语法高亮的代码块 (```)', shortcut: 'code', icon: 'code-2', keywords: 'code block pre 代码块 代码 源码' },
  { id: 'math', label: '数学公式块', desc: 'LaTeX 独立公式块 ($$)', shortcut: 'math', icon: 'sigma', keywords: 'math latex formula 公式 数学 算式' },
  { id: 'diagram', label: 'Mermaid 图表', desc: '流程图、时序图与架构图', shortcut: 'mermaid', icon: 'workflow', keywords: 'mermaid diagram chart 流程图 图表 架构图 时序图' },
  { id: 'hr', label: '水平分割线', desc: '章节视觉分隔线 (---)', shortcut: 'hr', icon: 'minus', keywords: 'hr divider line 分割线 分隔线 横线' },
  { id: 'toc', label: '文档目录', desc: '自动生成章节目录 ([TOC])', shortcut: 'toc', icon: 'file-text', keywords: 'toc contents outline 目录 大纲 导航' },
  { id: 'image', label: '插入图片', desc: '从本地选择并导入图片', shortcut: 'img', icon: 'image-plus', keywords: 'img image picture photo 图片 插图 照片' },
];
let slashSession = null;
let slashFilteredItems = [];
let slashActiveIndex = 0;

function closeSlashMenu() {
  slashSession = null;
  slashFilteredItems = [];
  slashActiveIndex = 0;
  const menu = find('#slash-menu');
  if (menu) menu.hidden = true;
}

function positionSlashMenu() {
  const menu = find('#slash-menu');
  if (!menu || menu.hidden) return;
  try {
    const anchor = activePane === 'source' ? sourceEditor.anchor : richEditor.anchor;
    if (!anchor) { closeSlashMenu(); return; }
    const width = menu.offsetWidth || 268;
    const height = menu.offsetHeight || 310;
    const left = Math.max(12, Math.min(window.innerWidth - width - 12, anchor.left));
    const belowTop = (anchor.bottom || (anchor.top + 24)) + 6;
    const top = (belowTop + height > window.innerHeight - 16 && anchor.top - height - 8 > 64)
      ? anchor.top - height - 8
      : Math.max(64, belowTop);
    menu.style.left = left + 'px';
    menu.style.top = top + 'px';
  } catch {
    closeSlashMenu();
  }
}

function renderSlashMenu() {
  const menu = find('#slash-menu');
  if (!menu || !slashSession) return;
  const q = (slashSession.query || '').trim().toLowerCase();
  slashFilteredItems = slashCommands.filter(cmd =>
    !q || cmd.id.includes(q) || cmd.shortcut.includes(q) || cmd.label.toLowerCase().includes(q) || cmd.keywords.toLowerCase().includes(q)
  );
  if (!slashFilteredItems.length) {
    menu.hidden = true;
    return;
  }
  slashActiveIndex = Math.max(0, Math.min(slashActiveIndex, slashFilteredItems.length - 1));
  menu.innerHTML = `<div class="slash-menu-header"><span>快捷插入块</span><kbd>↑↓ 选择 · Enter 确认</kbd></div><div class="slash-menu-list">${slashFilteredItems.map((cmd, idx) => `<button type="button" class="slash-menu-item${idx === slashActiveIndex ? ' active' : ''}" role="option" data-slash-command="${cmd.id}" aria-selected="${idx === slashActiveIndex}"><span class="slash-item-icon">${icon(cmd.icon)}</span><span class="slash-item-text"><strong>${cmd.label}</strong><small>${cmd.desc}</small></span><kbd class="slash-item-kbd">/${cmd.shortcut}</kbd></button>`).join('')}</div>`;
  createIcons({ icons: iconSet, nameAttr: 'data-lucide', attrs: { 'stroke-width': 1.75 }, root: menu });
  menu.hidden = false;
  positionSlashMenu();
  menu.querySelector('.slash-menu-item.active')?.scrollIntoView({ block: 'nearest' });
}

function checkSlashTriggerAfterEdit(change, origin) {
  if (origin !== 'source' && origin !== 'rich') {
    closeSlashMenu();
    return;
  }
  const trimmedInsert = change.insert.replace(/(?:\r?\n)+$/, '');
  if (!trimmedInsert && change.insert.includes('\n')) {
    closeSlashMenu();
    return;
  }
  const endPos = change.from + trimmedInsert.length;
  const src = documentSession.source;
  const lineStart = endPos > 0 ? src.lastIndexOf('\n', endPos - 1) + 1 : 0;
  const lineEndIdx = src.indexOf('\n', endPos);
  const lineEnd = lineEndIdx < 0 ? src.length : lineEndIdx;
  const beforeCursor = src.slice(lineStart, endPos);
  const afterCursor = src.slice(endPos, lineEnd);
  const match = beforeCursor.match(/^(\s*)\/([a-zA-Z0-9\u4e00-\u9fa5_-]*)$/);
  if (match && afterCursor.trim() === '') {
    const slashFrom = lineStart + match[1].length;
    const isNew = !slashSession || slashSession.slashFrom !== slashFrom;
    slashSession = { lineStart, slashFrom, to: endPos, query: match[2] };
    if (isNew) slashActiveIndex = 0;
    renderSlashMenu();
  } else {
    closeSlashMenu();
  }
}

function executeSlashCommand(commandId) {
  const current = slashSession;
  closeSlashMenu();
  if (!current) return;
  const from = current.slashFrom;
  const to = Math.max(from, Math.min(documentSession.source.length, selection.from >= from && selection.from <= current.to + 4 ? selection.from : current.to));
  const blockReplacements = {
    'heading-1': { text: '# ', cursorOffset: 2 },
    'heading-2': { text: '## ', cursorOffset: 3 },
    'heading-3': { text: '### ', cursorOffset: 4 },
    'heading-4': { text: '#### ', cursorOffset: 5 },
    'task-list': { text: '- [ ] ', cursorOffset: 6 },
    bullet: { text: '- ', cursorOffset: 2 },
    ordered: { text: '1. ', cursorOffset: 3 },
    'callout-note': { text: '> [!NOTE]\n> ', cursorOffset: 12 },
    'callout-tip': { text: '> [!TIP]\n> ', cursorOffset: 11 },
    'callout-important': { text: '> [!IMPORTANT]\n> ', cursorOffset: 17 },
    'callout-warning': { text: '> [!WARNING]\n> ', cursorOffset: 15 },
    'callout-caution': { text: '> [!CAUTION]\n> ', cursorOffset: 15 },
    quote: { text: '> ', cursorOffset: 2 },
    hr: { text: '---\n\n', cursorOffset: 5 },
    toc: { text: '[TOC]\n\n', cursorOffset: 7 },
    table: { text: '| 列 1 | 列 2 | 列 3 |\n| --- | --- | --- |\n| 内容 | 内容 | 内容 |\n\n', cursorOffset: 2 },
    'code-block': { text: '```javascript\n\n```\n', cursorOffset: 14 },
  };
  if (blockReplacements[commandId]) {
    const spec = blockReplacements[commandId];
    changeDocument({ from, to, insert: spec.text }, 'command');
    const nextPos = from + spec.cursorOffset;
    selection = { from: nextPos, to: nextPos };
    richEditor.syncFromSource(documentSession.source);
    if (activePane === 'source') { sourceEditor.reveal(nextPos); sourceEditor.focus(); }
    else { richEditor.reveal(nextPos); richEditor.focus(); }
    setSelection(nextPos, nextPos);
    return;
  }
  if (commandId === 'image') {
    if (activePane === 'rich' && settings.rich && richEditor.view) {
      // Remove `/img` directly in ProseMirror so the empty paragraph on that exact line stays intact!
      const pmState = richEditor.view.state;
      const $head = pmState.selection.$head;
      if ($head.parent.isTextblock) {
        const blockStart = $head.start();
        const blockEnd = $head.end();
        const blockText = $head.parent.textContent || '';
        if (/^\s*\/[a-zA-Z0-9\u4e00-\u9fa5_-]*\s*$/.test(blockText)) {
          richEditor.view.dispatch(pmState.tr.delete(blockStart, blockEnd));
        }
      }
      pendingImageInsertTarget = captureCurrentImageInsertTarget();
      find('#image-input').click();
      return;
    }
    changeDocument({ from, to, insert: '' }, 'command');
    selection = { from, to: from };
    richEditor.syncFromSource(documentSession.source);
    setSelection(from, from);
    pendingImageInsertTarget = { pane: 'source', sourceFrom: from, sourceTo: from };
    find('#image-input').click();
    return;
  }
  changeDocument({ from, to, insert: '' }, 'command');
  selection = { from, to: from };
  richEditor.syncFromSource(documentSession.source);
  setSelection(from, from);
  action(commandId).catch(showError);
}

function detectSourceInlineFormats(from, to) {
  if (from >= to) return {};
  const src = documentSession.source;
  const selected = src.slice(from, to);
  const wrappedBy = w =>
    (selected.length > w.length * 2 && selected.startsWith(w) && selected.endsWith(w)) ||
    (from >= w.length && src.slice(from - w.length, from) === w && src.slice(to, to + w.length) === w);
  const bold = wrappedBy('**') || wrappedBy('__');
  const strike = wrappedBy('~~');
  const code = wrappedBy('`');
  const italic = (wrappedBy('*') && (!bold || wrappedBy('***'))) || (wrappedBy('_') && !wrappedBy('__'));
  const link = /^\[[^\]]+\]\([^)]+\)$/.test(selected) || (from >= 1 && src[from - 1] === '[' && /^\]\([^)]+\)/.test(src.slice(to)));
  return { bold, italic, strike, code, link };
}

function getActiveSelectionHighlightMark() {
  const from = Math.min(selection.from, selection.to);
  const to = Math.max(selection.from, selection.to);
  if (from < to) {
    return documentSession.highlights.find(m => m.from < to && m.to > from) || null;
  }
  return documentSession.highlights.find(m => m.from <= from && m.to >= from) || null;
}

function updateSelectionToolsState() {
  const toolbar = find('#selection-tools');
  if (!toolbar) return;
  const formats = activePane === 'rich' ? richEditor.activeFormats() : detectSourceInlineFormats(selection.from, selection.to);
  for (const btn of toolbar.querySelectorAll('.selection-format-button[data-selection-action]')) {
    const key = btn.dataset.selectionAction;
    if (key in formats) {
      btn.classList.toggle('active', !!formats[key]);
      btn.setAttribute('aria-pressed', String(!!formats[key]));
    }
  }
  const activeMark = getActiveSelectionHighlightMark();
  for (const swatch of toolbar.querySelectorAll('.color-swatch[data-color]')) {
    const isMatched = activeMark?.color === swatch.dataset.color;
    swatch.classList.toggle('active', isMatched);
    swatch.setAttribute('aria-pressed', String(isMatched));
  }
  const noteTrigger = find('#selection-note-trigger');
  if (noteTrigger) {
    const hasNote = Boolean(activeMark?.note && String(activeMark.note).trim());
    noteTrigger.classList.toggle('active', hasNote);
    noteTrigger.setAttribute('aria-pressed', String(hasNote));
    noteTrigger.title = hasNote ? `编辑高亮批注：${activeMark.note}` : '为当前高亮添加审阅批注';
  }
  const nudgeGroup = find('#selection-nudge-group');
  if (nudgeGroup) {
    nudgeGroup.hidden = !activeMark;
  }
}

function changeDocument(change, origin) {
  if (!documentSession.replace(change)) return;
  shiftBookmarksOnChange(change);
  searchCursor = mapSearchCursor(searchCursor, change);
  searchWorker?.postMessage({ type: 'change', change, revision: documentSession.revision });
  if (origin !== 'source') sourceEditor.replace(change);
  if (origin !== 'rich') richEditor.schedule(documentSession.source);
  checkSlashTriggerAfterEdit(change, origin);
  changed();
}
function history(action) {
  closeSlashMenu();
  richEditor.flush();
  const before = documentSession.source;
  if (!documentSession[action]()) return false;
  if (before !== documentSession.source) {
    const diff = minimalChange(before, documentSession.source);
    searchCursor = mapSearchCursor(searchCursor, diff);
    sourceEditor.replace(diff);
  }
  richEditor.syncFromSource(documentSession.source);
  sourceEditor.refresh();
  searchWorker?.postMessage({ type: 'document', source: documentSession.source, revision: documentSession.revision });
  changed();
  return true;
}
function hasSelectedText() {
  if (selection.from >= selection.to) return false;
  if (!documentSession.source.slice(selection.from, selection.to).trim()) return false;
  return activePane === 'source' ? sourceEditor.hasTextSelection : richEditor.hasTextSelection;
}
function setSelection(from, to) {
  selection = { from: Math.max(0, Math.min(from, to)), to: Math.min(documentSession.source.length, Math.max(from, to)) };
  updateStatus();
  if (slashSession) {
    const lineStart = selection.from > 0 ? documentSession.source.lastIndexOf('\n', selection.from - 1) + 1 : 0;
    const beforeCursor = documentSession.source.slice(lineStart, selection.from);
    if (selection.from !== selection.to || lineStart !== slashSession.lineStart || !/^(\s*)\/([a-zA-Z0-9\u4e00-\u9fa5_-]*)$/.test(beforeCursor)) {
      closeSlashMenu();
    } else {
      slashSession.to = selection.from;
      slashSession.query = RegExp.$2;
      renderSlashMenu();
    }
  }
  clearTimeout(window.selectionTimer);
  if (!hasSelectedText()) find('#selection-tools').hidden = true;
  window.selectionTimer = setTimeout(() => {
    const toolbar = find('#selection-tools');
    if (!hasSelectedText() || find('dialog[open]') || document.activeElement?.closest('.search-panel, .search-results-panel')) { toolbar.hidden = true; return; }
    try {
      const fnPop = find('#footnote-popover');
      if (fnPop) fnPop.hidden = true;
      const anchor = activePane === 'source' ? sourceEditor.anchor : richEditor.anchor;
      updateSelectionToolsState();
      toolbar.hidden = false;
      const width = toolbar.offsetWidth;
      toolbar.style.left = Math.max(8, Math.min(window.innerWidth - width - 8, anchor.left - 30)) + 'px';
      toolbar.style.top = Math.max(72, anchor.top - 52) + 'px';
    } catch { toolbar.hidden = true; }
  }, 130);
  syncTableToolsState();
  syncBookmarkButtonState();
  if (activePane === 'source' || !settings.rich) scheduleOutlineFollow();
  if (!find('#word-stats-popover')?.hidden) renderWordStatsPopover();
}
function paint(color, keepToolbarOpen = false) {
  richEditor.flush();
  let from = Math.max(0, Math.min(selection.from, selection.to));
  let to = Math.min(documentSession.source.length, Math.max(selection.from, selection.to));
  if (from >= to && activePane === 'rich' && richEditor.hasTextSelection) {
    const { selection: pmSel, doc: pmDoc } = richEditor.view.state;
    const rawFrom = richEditor.resolveLiveSourcePos(pmDoc, pmSel.from, 1);
    const rawTo = richEditor.resolveLiveSourcePos(pmDoc, pmSel.to, -1);
    from = Math.max(0, Math.min(rawFrom, rawTo));
    to = Math.min(documentSession.source.length, Math.max(rawFrom, rawTo));
  }
  if (color === null && from >= to) {
    const overlapping = documentSession.highlights.find(m => m.from <= from && m.to >= from);
    if (overlapping) {
      from = overlapping.from;
      to = overlapping.to;
    }
  }
  const subranges = color !== null && from < to
    ? extractSourceHighlightSubranges(richEditor.parsed, from, to)
    : [{ from, to }];
  const activeExact = color !== null && from < to && subranges.length > 0 && subranges.every(r =>
    documentSession.highlights.some(m => m.from <= r.from && m.to >= r.to && m.color === color)
  );
  const targetColor = activeExact ? null : color;
  const painted = targetColor !== null && subranges.length > 1
    ? documentSession.paintRanges(subranges, targetColor, settings.opacity)
    : documentSession.paint(from, to, targetColor, settings.opacity);
  if (!painted) {
    if (!keepToolbarOpen) find('#selection-tools').hidden = true;
    return false;
  }
  sourceEditor.refresh();
  richEditor.refresh();
  changed();
  updateNavigation();
  updateSelectionToolsState();
  if (!find('#highlight-index-popover')?.hidden) renderHighlightIndexPopover();
  if (!keepToolbarOpen) {
    const noteEditor = find('#selection-note-editor');
    if (noteEditor) noteEditor.hidden = true;
    find('#selection-tools').hidden = true;
  }
  return true;
}
function readBookmarksMap() {
  try {
    const raw = localStorage.getItem(BOOKMARKS_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}
function ensureBookmarksLoadedForDocument() {
  const key = currentOutlineStorageId();
  if (bookmarksLoadedKey !== key) {
    bookmarksLoadedKey = key;
    const map = readBookmarksMap();
    const list = Array.isArray(map[key]) ? map[key] : [];
    currentDocBookmarks = list
      .filter(b => b && Number.isFinite(b.from) && b.from >= 0)
      .map(b => ({
        id: String(b.id || `bm-${b.from}`),
        from: Math.max(0, Math.min(documentSession.source.length, Math.floor(b.from))),
        label: String(b.label || '').slice(0, 80),
        line: Math.max(1, Number(b.line) || 1),
      }))
      .sort((a, b) => a.from - b.from);
  }
  return currentDocBookmarks;
}
function persistCurrentBookmarks() {
  try {
    const map = readBookmarksMap();
    const key = currentOutlineStorageId();
    delete map[key];
    if (currentDocBookmarks.length > 0) {
      map[key] = currentDocBookmarks.slice(0, 50);
    }
    const keys = Object.keys(map);
    while (keys.length > 60) delete map[keys.shift()];
    localStorage.setItem(BOOKMARKS_STORAGE_KEY, JSON.stringify(map));
  } catch {}
}
function computeLineBoundsAt(source, pos) {
  const safe = Math.max(0, Math.min(source.length, pos));
  const lineStart = safe > 0 ? source.lastIndexOf('\n', safe - 1) + 1 : 0;
  const nl = source.indexOf('\n', safe);
  const lineEnd = nl >= 0 ? nl : source.length;
  let line = 1;
  for (let i = 0; i < lineStart; i++) {
    if (source.charCodeAt(i) === 10) line++;
  }
  return { lineStart, lineEnd, line };
}
function findBookmarkNearSelection() {
  ensureBookmarksLoadedForDocument();
  if (!currentDocBookmarks.length) return null;
  const { lineStart, lineEnd } = computeLineBoundsAt(documentSession.source, selection.from);
  return currentDocBookmarks.find(b => b.from >= lineStart && b.from <= lineEnd) || null;
}
function syncBookmarkButtonState() {
  const btn = find('#pane-bookmark-button');
  if (!btn) return;
  const active = Boolean(findBookmarkNearSelection());
  btn.classList.toggle('active', active);
  btn.setAttribute('aria-pressed', String(active));
  btn.title = active ? '移除当前行页内书签 (Ctrl+Alt+B)' : '在当前位置添加页内书签 (Ctrl+Alt+B)';
}
function shiftBookmarksOnChange(change) {
  ensureBookmarksLoadedForDocument();
  if (!currentDocBookmarks.length || !change) return;
  const delta = (change.insert?.length || 0) - (change.to - change.from);
  if (delta === 0) return;
  let mutated = false;
  for (const bm of currentDocBookmarks) {
    if (bm.from >= change.to) {
      bm.from = Math.max(0, bm.from + delta);
      mutated = true;
    } else if (bm.from > change.from) {
      bm.from = change.from;
      mutated = true;
    }
  }
  if (mutated) {
    for (const bm of currentDocBookmarks) {
      bm.line = computeLineBoundsAt(documentSession.source, bm.from).line;
    }
    persistCurrentBookmarks();
  }
}
function toggleBookmarkAtSelection() {
  richEditor.flush();
  ensureBookmarksLoadedForDocument();
  const existing = findBookmarkNearSelection();
  if (existing) {
    currentDocBookmarks = currentDocBookmarks.filter(b => b.id !== existing.id);
    persistCurrentBookmarks();
    syncBookmarkButtonState();
    updateNavigation();
    toast('已移除当前行页内书签');
    return false;
  }
  const src = documentSession.source;
  const { lineStart, lineEnd, line } = computeLineBoundsAt(src, selection.from);
  let rawLabel = src.slice(lineStart, lineEnd).replace(/^[#>*\-\d.\s[\]xX]+/, '').replace(/[`*_~=]/g, '').trim();
  if (!rawLabel) {
    const headings = outlineOf(richEditor.parsed);
    const parentH = [...headings].reverse().find(h => h.from <= lineStart);
    rawLabel = parentH?.text ? `${parentH.text} · 第 ${line} 行` : `第 ${line} 行书签`;
  }
  const label = rawLabel.length > 56 ? rawLabel.slice(0, 56) + '…' : rawLabel;
  currentDocBookmarks.push({
    id: `bm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    from: lineStart,
    line,
    label,
  });
  currentDocBookmarks.sort((a, b) => a.from - b.from);
  persistCurrentBookmarks();
  syncBookmarkButtonState();
  updateNavigation();
  toast(`已添加页内书签：${label}`);
  return true;
}
function removeBookmarkById(bookmarkId) {
  ensureBookmarksLoadedForDocument();
  const next = currentDocBookmarks.filter(b => b.id !== bookmarkId);
  if (next.length === currentDocBookmarks.length) return;
  currentDocBookmarks = next;
  persistCurrentBookmarks();
  syncBookmarkButtonState();
  updateNavigation();
}
function editBookmarkLabelById(bookmarkId, nextLabel) {
  ensureBookmarksLoadedForDocument();
  const bm = currentDocBookmarks.find(b => b.id === bookmarkId);
  activeBookmarkEditingId = '';
  if (!bm) {
    updateNavigation();
    if (!find('#highlight-index-popover')?.hidden) renderHighlightIndexPopover();
    return false;
  }
  const clean = String(nextLabel || '').trim().slice(0, 80);
  if (!clean) {
    updateNavigation();
    if (!find('#highlight-index-popover')?.hidden) renderHighlightIndexPopover();
    return false;
  }
  bm.label = clean;
  persistCurrentBookmarks();
  updateNavigation();
  if (!find('#highlight-index-popover')?.hidden) renderHighlightIndexPopover();
  toast(`已更新页内书签名称：${clean}`);
  return true;
}
function renderScrollbarMarkerRail() {
  const rail = find('#scrollbar-marker-rail');
  if (!rail) return;
  const marks = documentSession.highlights || [];
  const bookmarks = ensureBookmarksLoadedForDocument();
  if (!marks.length && !bookmarks.length) {
    rail.hidden = true;
    rail.replaceChildren();
    return;
  }
  const ticks = computeScrollbarMarkerTicks({
    sourceLength: documentSession.source.length,
    highlights: marks,
    bookmarks,
    headings: outlineEntries,
  });
  if (!ticks.length) {
    rail.hidden = true;
    rail.replaceChildren();
    return;
  }
  rail.hidden = false;
  rail.replaceChildren();
  for (const tick of ticks) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `scrollbar-marker-tick is-${tick.kind}`;
    btn.dataset.markerKind = tick.kind;
    btn.dataset.markerFrom = String(tick.from);
    btn.dataset.markerTo = String(tick.to);
    btn.style.top = `${(tick.ratio * 100).toFixed(2)}%`;
    if (tick.kind === 'highlight') {
      const hex = highlightColors[tick.color] || highlightColors.yellow;
      btn.style.setProperty('--tick-color', hex);
      const colorLabel = swatchNames[tick.color] || '高亮';
      const tip = `${colorLabel}${tick.headingText ? ` · ${tick.headingText}` : ''}${tick.note ? ` · 批注：${tick.note}` : ''}`;
      btn.title = tip;
      btn.setAttribute('aria-label', tip);
    } else {
      const tip = `页内书签 · ${tick.label || '阅读书签'}${tick.headingText ? `（${tick.headingText}）` : ''}`;
      btn.title = tip;
      btn.setAttribute('aria-label', tip);
    }
    btn.addEventListener('click', event => {
      event.stopPropagation();
      reveal(tick.from, tick.to);
    });
    rail.append(btn);
  }
}
let collapsedOutlineFroms = new Set();
let outlineFilterQuery = '';
function currentOutlineStorageId() {
  const raw = documentInfo?.path || recoveryDocumentId || documentInfo?.name || 'untitled';
  return String(raw).replaceAll('\\', '/');
}
function readOutlineDepthMap() {
  try {
    const raw = localStorage.getItem(OUTLINE_DEPTH_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}
function persistOutlineDepthPreference(depth) {
  try {
    const map = readOutlineDepthMap();
    const key = currentOutlineStorageId();
    delete map[key];
    if (depth > 0) map[key] = depth;
    const keys = Object.keys(map);
    while (keys.length > 60) delete map[keys.shift()];
    localStorage.setItem(OUTLINE_DEPTH_STORAGE_KEY, JSON.stringify(map));
  } catch {}
}
function collectCollapsibleOutlineFroms() {
  const froms = [];
  for (const [index, heading] of outlineEntries.entries()) {
    const lvl = Math.min(heading.level, 4);
    const hasChildren = lvl <= 3 && index + 1 < outlineEntries.length && outlineEntries[index + 1].level > heading.level;
    if (hasChildren) froms.push(heading.from);
  }
  return froms;
}
function syncOutlineDepthButtons() {
  const bar = find('#outline-filter-bar');
  if (!bar) return;
  for (const btn of bar.querySelectorAll('[data-outline-depth]')) {
    const active = Number(btn.dataset.outlineDepth) === outlineMaxDepth;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
  }
  const foldAllBtn = bar.querySelector('#outline-fold-all-toggle');
  if (foldAllBtn) {
    const parentFroms = collectCollapsibleOutlineFroms();
    const allCollapsed = parentFroms.length > 0 && parentFroms.every(from => collapsedOutlineFroms.has(from));
    foldAllBtn.classList.toggle('active', allCollapsed);
    foldAllBtn.setAttribute('aria-pressed', String(allCollapsed));
    foldAllBtn.textContent = allCollapsed ? '展开全部' : '折叠全部';
    foldAllBtn.title = allCollapsed ? '一键展开全部目录子章节（不滚动正文）' : '一键折叠全部目录子章节（不滚动正文）';
  }
}
function toggleOutlineFoldAll() {
  const parentFroms = collectCollapsibleOutlineFroms();
  if (!parentFroms.length) return { collapsedAll: false, count: 0 };
  const allCollapsed = parentFroms.every(from => collapsedOutlineFroms.has(from));
  if (allCollapsed) {
    applyOutlineDepthRule(0, true);
    return { collapsedAll: false, count: parentFroms.length };
  }
  outlineMaxDepth = -1;
  collapsedOutlineFroms.clear();
  for (const from of parentFroms) collapsedOutlineFroms.add(from);
  syncOutlineDepthButtons();
  applyOutlineVisibility();
  return { collapsedAll: true, count: parentFroms.length };
}
function applyOutlineDepthRule(depth, persist = true) {
  const normalized = [0, 1, 2].includes(Number(depth)) ? Number(depth) : 0;
  outlineMaxDepth = normalized;
  collapsedOutlineFroms.clear();
  if (normalized > 0) {
    for (const [index, heading] of outlineEntries.entries()) {
      const hasChildren = heading.level <= 3 && index + 1 < outlineEntries.length && outlineEntries[index + 1].level > heading.level;
      if (hasChildren && heading.level >= normalized) {
        collapsedOutlineFroms.add(heading.from);
      }
    }
  }
  syncOutlineDepthButtons();
  if (persist) persistOutlineDepthPreference(normalized);
  applyOutlineVisibility();
}
function ensureOutlineDepthLoadedForDocument() {
  const key = currentOutlineStorageId();
  if (outlineStateLoadedKey !== key) {
    outlineStateLoadedKey = key;
    const map = readOutlineDepthMap();
    const saved = Number(map[key] || 0);
    outlineMaxDepth = [0, 1, 2].includes(saved) ? saved : 0;
  }
  if (outlineMaxDepth > 0) {
    collapsedOutlineFroms.clear();
    for (const [index, heading] of outlineEntries.entries()) {
      const hasChildren = heading.level <= 3 && index + 1 < outlineEntries.length && outlineEntries[index + 1].level > heading.level;
      if (hasChildren && heading.level >= outlineMaxDepth) {
        collapsedOutlineFroms.add(heading.from);
      }
    }
  }
  syncOutlineDepthButtons();
}
function applyOutlineVisibility() {
  const query = outlineFilterQuery.trim().toLowerCase();
  let hiddenBelowLevel = Infinity;
  for (const [index, heading] of outlineEntries.entries()) {
    const item = outlineItems[index];
    if (!item) continue;
    if (heading.level <= hiddenBelowLevel) hiddenBelowLevel = Infinity;
    const collapsedByParent = !query && heading.level > hiddenBelowLevel;
    const isCollapsed = collapsedOutlineFroms.has(heading.from);
    if (!query && isCollapsed && hiddenBelowLevel === Infinity) hiddenBelowLevel = heading.level;
    const toggle = item.querySelector('.outline-fold-toggle');
    if (toggle) {
      toggle.setAttribute('aria-expanded', String(!isCollapsed));
      toggle.classList.toggle('collapsed', isCollapsed);
    }
    const matchesFilter = !query || (heading.text || '').toLowerCase().includes(query);
    item.hidden = collapsedByParent || !matchesFilter;
  }
  const visible = outlineItems.filter(el => el && !el.hidden);
  for (let i = 0; i < visible.length; i++) {
    const cur = visible[i];
    const nextLvl = i + 1 < visible.length ? Number(visible[i + 1].dataset.level || 1) : 1;
    cur.classList.toggle('end-l2', nextLvl < 2);
    cur.classList.toggle('end-l3', nextLvl < 3);
    cur.classList.toggle('end-l4', nextLvl < 4);
  }
  syncOutlineDepthButtons();
}
let lastOutlineStructureKey = null;
let outlineRebuildCount = 0;
let outlineItemPatchCount = 0;
let outlineItemSkipCount = 0;
window.__inkletOutlineStats = {
  get rebuildCount() { return outlineRebuildCount; },
  get itemPatchCount() { return outlineItemPatchCount; },
  get itemSkipCount() { return outlineItemSkipCount; },
};

function computeOutlineStructureKey(headings) {
  if (!headings.length) return '';
  const parts = new Array(headings.length);
  for (let i = 0; i < headings.length; i++) {
    const h = headings[i];
    const lvl = Math.min(h.level, 4);
    const hasChildren = lvl <= 3 && i + 1 < headings.length && headings[i + 1].level > h.level ? 1 : 0;
    parts[i] = `${lvl}:${hasChildren}:${h.text || ''}`;
  }
  return parts.join('\0');
}

function updateNavigation() {
  const outline = find('#outline');
  const headings = outlineOf(richEditor.parsed);
  const structureKey = computeOutlineStructureKey(headings);
  outlineEntries = headings;
  outlineModel = richEditor.parsed;
  lastOutlineFollowState = null;

  if (structureKey === lastOutlineStructureKey && outlineItems.length === headings.length && outline.childElementCount === headings.length) {
    if (outlineMaxDepth === -1 && collapsedOutlineFroms.size > 0) {
      const remapped = new Set();
      for (let index = 0; index < headings.length; index++) {
        const prevFrom = Number(outlineItems[index]._lastFrom ?? outlineItems[index].dataset.outlineFrom);
        if (collapsedOutlineFroms.has(prevFrom)) remapped.add(headings[index].from);
      }
      collapsedOutlineFroms.clear();
      for (const f of remapped) collapsedOutlineFroms.add(f);
    }
    ensureOutlineDepthLoadedForDocument();
    let foldStateDirtied = false;
    for (let index = 0; index < headings.length; index++) {
      const heading = headings[index];
      const item = outlineItems[index];
      const secWords = Number(heading.sectionWords) || 0;
      const secMins = Number(heading.sectionMinutes) || 1;
      const isExpanded = !collapsedOutlineFroms.has(heading.from);
      if (item._lastFrom === heading.from && item._lastSectionWords === secWords && item._lastExpanded === isExpanded) {
        outlineItemSkipCount++;
        continue;
      }
      outlineItemPatchCount++;
      if (item._lastFrom !== heading.from) {
        item._lastFrom = heading.from;
        item.dataset.outlineFrom = String(heading.from);
        if (item._foldToggle) item._foldToggle.dataset.outlineToggle = String(heading.from);
        if (item._copyBtn) item._copyBtn.dataset.outlineCopySection = String(heading.from);
      }
      if (item._lastSectionWords !== secWords) {
        item._lastSectionWords = secWords;
        item.dataset.sectionWords = String(secWords);
        if (secWords > 0) {
          item.dataset.sectionMeta = secWords >= 1000 ? `${(secWords / 1000).toFixed(1)}k` : `${secWords}字`;
        } else {
          delete item.dataset.sectionMeta;
        }
        item.title = secWords > 0 ? `${heading.text || '未命名标题'} · 约 ${secWords} 字（约 ${secMins} 分钟）` : (heading.text || '未命名标题');
      }
      if (item._lastExpanded !== isExpanded) {
        item._lastExpanded = isExpanded;
        foldStateDirtied = true;
        if (item._foldToggle) item._foldToggle.setAttribute('aria-expanded', String(isExpanded));
      }
    }
    if (foldStateDirtied) applyOutlineVisibility();
  } else {
    lastOutlineStructureKey = structureKey;
    outlineRebuildCount++;
    outline.replaceChildren();
    outlineItems = [];
    activeOutlineItem = null;
    ensureOutlineDepthLoadedForDocument();
    let hasFoldToggles = false;
    for (const [index, heading] of headings.entries()) {
      const item = document.createElement('button');
      item.type = 'button';
      item.textContent = heading.text || '未命名标题';
      item.className = 'outline-item';
      item.dataset.outlineFrom = String(heading.from);
      const lvl = Math.min(heading.level, 4);
      const hasChildren = lvl <= 3 && index + 1 < headings.length && headings[index + 1].level > heading.level;
      item.dataset.level = String(lvl);
      item.style.paddingLeft = (hasChildren ? 9 + (lvl - 1) * 13 : 10 + (lvl - 1) * 13) + 'px';
      const secWords = Number(heading.sectionWords) || 0;
      const secMins = Number(heading.sectionMinutes) || 1;
      const isExpanded = !collapsedOutlineFroms.has(heading.from);
      item._lastFrom = heading.from;
      item._lastSectionWords = secWords;
      item._lastExpanded = isExpanded;
      item._foldToggle = null;
      item.dataset.sectionWords = String(secWords);
      if (secWords > 0) {
        item.dataset.sectionMeta = secWords >= 1000 ? `${(secWords / 1000).toFixed(1)}k` : `${secWords}字`;
      }
      item.title = secWords > 0 ? `${heading.text || '未命名标题'} · 约 ${secWords} 字（约 ${secMins} 分钟）` : (heading.text || '未命名标题');
      if (hasChildren) {
        hasFoldToggles = true;
        item.classList.add('has-children');
        const fold = document.createElement('span');
        fold.className = 'outline-fold-toggle';
        fold.dataset.outlineToggle = String(heading.from);
        fold.setAttribute('role', 'button');
        fold.setAttribute('aria-label', '展开或收起子章节');
        fold.setAttribute('aria-expanded', String(isExpanded));
        fold.innerHTML = icon('chevron-down');
        fold.addEventListener('pointerdown', event => { event.stopPropagation(); event.preventDefault(); });
        fold.addEventListener('click', event => {
          event.stopPropagation(); event.preventDefault();
          const curFrom = Number(fold.dataset.outlineToggle);
          outlineMaxDepth = -1;
          syncOutlineDepthButtons();
          if (collapsedOutlineFroms.has(curFrom)) collapsedOutlineFroms.delete(curFrom);
          else collapsedOutlineFroms.add(curFrom);
          item._lastExpanded = !collapsedOutlineFroms.has(curFrom);
          applyOutlineVisibility();
        });
        item._foldToggle = fold;
        item.prepend(fold);
      }
      item.addEventListener('pointerdown', event => {
        if (event.button !== 0 || event.target.closest('.outline-fold-toggle') || event.target.closest('[data-outline-copy-section]')) return;
        event.preventDefault();
        richEditor.navigateHeading(headingIntent(outlineEntries, index));
      });
      item.addEventListener('click', event => { if (event.detail === 0 && !event.target.closest('.outline-fold-toggle') && !event.target.closest('[data-outline-copy-section]')) richEditor.navigateHeading(headingIntent(outlineEntries, index)); });
      const copySecBtn = document.createElement('span');
      copySecBtn.className = 'outline-copy-section-btn';
      copySecBtn.dataset.outlineCopySection = String(heading.from);
      copySecBtn.setAttribute('role', 'button');
      copySecBtn.setAttribute('tabindex', '-1');
      copySecBtn.title = `复制「${heading.text || '本节'}」含子章节 Markdown`;
      copySecBtn.setAttribute('aria-label', `复制「${heading.text || '本节'}」含子章节 Markdown`);
      copySecBtn.addEventListener('pointerdown', event => { event.stopPropagation(); event.preventDefault(); });
      copySecBtn.addEventListener('click', event => {
        event.stopPropagation(); event.preventDefault();
        const targetFrom = Number(copySecBtn.dataset.outlineCopySection);
        copyOutlineSectionByFrom(targetFrom);
      });
      item._copyBtn = copySecBtn;
      item.appendChild(copySecBtn);
      outline.appendChild(item);
      outlineItems.push(item);
    }
    if (hasFoldToggles) createIcons({ icons: iconSet, nameAttr: 'data-lucide', attrs: { 'stroke-width': 1.7 }, root: outline });
    applyOutlineVisibility();
  }
  const marks = find('#marks-list');
  marks.replaceChildren();
  const bookmarks = ensureBookmarksLoadedForDocument();
  const highlightTotal = documentSession.highlights.length;
  const markTotal = highlightTotal + bookmarks.length;
  find('#mark-count').textContent = markTotal;
  const hlTrigger = find('#highlight-index-trigger');
  if (hlTrigger) {
    hlTrigger.dataset.markCount = markTotal > 0 ? String(markTotal) : '';
    hlTrigger.title = markTotal > 0 ? `阅读标记与书签索引（${markTotal} 处）` : '阅读高亮标记索引';
  }
  const marksBar = document.createElement('div');
  marksBar.className = 'marks-sidebar-toolbar';
  const addBmBtn = document.createElement('button');
  addBmBtn.type = 'button';
  addBmBtn.className = 'small-command marks-add-bookmark-btn';
  addBmBtn.dataset.action = 'toggle-bookmark';
  addBmBtn.title = '在当前光标所在行添加或移除页内书签 (Ctrl+Alt+B)';
  addBmBtn.innerHTML = `${icon('bookmark')}<span>${findBookmarkNearSelection() ? '移除当前行书签' : '添加页内书签'}</span>`;
  marksBar.append(addBmBtn);
  if (highlightTotal > 0) {
    const copyAllBtn = document.createElement('button');
    copyAllBtn.type = 'button';
    copyAllBtn.className = 'small-command marks-copy-excerpts-btn';
    copyAllBtn.dataset.action = 'copy-highlights-markdown';
    copyAllBtn.title = '按章节分组复制全部高亮标记为 Markdown 引用摘录';
    copyAllBtn.innerHTML = `${icon('copy')}<span>复制摘录 (${highlightTotal})</span>`;
    marksBar.append(copyAllBtn);
  }
  const hubBtn = document.createElement('button');
  hubBtn.type = 'button';
  hubBtn.className = 'small-command marks-workspace-hub-btn';
  hubBtn.dataset.action = 'open-workspace-marks';
  hubBtn.title = '打开跨文档高亮与批注汇总中心';
  hubBtn.innerHTML = `${icon('highlighter')}<span>汇总中心</span>`;
  marksBar.append(hubBtn);
  marks.appendChild(marksBar);
  if (markTotal > 0) {
    const searchWrap = document.createElement('div');
    searchWrap.className = 'marks-sidebar-search-row';
    const searchIconSpan = document.createElement('span');
    searchIconSpan.className = 'marks-sidebar-search-icon';
    searchIconSpan.innerHTML = icon('search');
    const searchInput = document.createElement('input');
    searchInput.type = 'search';
    searchInput.id = 'marks-sidebar-search';
    searchInput.className = 'marks-sidebar-search-input';
    searchInput.placeholder = '检索标记、批注或书签...';
    searchInput.setAttribute('aria-label', '检索当前文档标记、批注或书签');
    searchInput.value = highlightIndexSearchQuery;
    searchInput.addEventListener('input', event => {
      highlightIndexSearchQuery = event.target.value;
      updateNavigation();
      if (!find('#highlight-index-popover')?.hidden) renderHighlightIndexPopover();
    });
    const navPrevBtn = document.createElement('button');
    navPrevBtn.type = 'button';
    navPrevBtn.className = 'icon-button highlight-nav-step-btn';
    navPrevBtn.dataset.action = 'highlight-nav-prev';
    navPrevBtn.title = '上一处高亮/批注 (Alt+[)';
    navPrevBtn.setAttribute('aria-label', '上一处高亮或批注');
    navPrevBtn.innerHTML = icon('chevron-up');
    const navNextBtn = document.createElement('button');
    navNextBtn.type = 'button';
    navNextBtn.className = 'icon-button highlight-nav-step-btn';
    navNextBtn.dataset.action = 'highlight-nav-next';
    navNextBtn.title = '下一处高亮/批注 (Alt+])';
    navNextBtn.setAttribute('aria-label', '下一处高亮或批注');
    navNextBtn.innerHTML = icon('chevron-down');
    searchWrap.append(searchIconSpan, searchInput, navPrevBtn, navNextBtn);
    marks.appendChild(searchWrap);
  }
  const filteredSidebarBookmarks = bookmarks.filter(bm => matchesBookmarkSearch(bm, highlightIndexSearchQuery, outlineEntries));
  const filteredSidebarHighlights = documentSession.highlights.filter(m => matchesHighlightSearch(m, highlightIndexSearchQuery));
  if (filteredSidebarBookmarks.length > 0) {
    const bmHeader = document.createElement('div');
    bmHeader.className = 'marks-group-heading';
    bmHeader.textContent = `页内书签 (${filteredSidebarBookmarks.length}${filteredSidebarBookmarks.length !== bookmarks.length ? `/${bookmarks.length}` : ''})`;
    marks.appendChild(bmHeader);
    for (const bm of filteredSidebarBookmarks) {
      marks.appendChild(createBookmarkRowElement(bm, 'sidebar', outlineEntries));
    }
  }
  if (filteredSidebarHighlights.length > 0 && filteredSidebarBookmarks.length > 0) {
    const hlHeader = document.createElement('div');
    hlHeader.className = 'marks-group-heading';
    hlHeader.textContent = `荧光高亮 (${filteredSidebarHighlights.length}${filteredSidebarHighlights.length !== highlightTotal ? `/${highlightTotal}` : ''})`;
    marks.appendChild(hlHeader);
  }
  for (const mark of filteredSidebarHighlights) {
    marks.appendChild(createMarkRowElement(mark, 'sidebar'));
  }
  createIcons({ icons: iconSet, nameAttr: 'data-lucide', attrs: { 'stroke-width': 1.8 }, root: marks });
  syncBookmarkButtonState();
  renderScrollbarMarkerRail();
  if (!find('#highlight-index-popover')?.hidden) renderHighlightIndexPopover();
  if (documentSession.unresolved.length) {
    const notice = document.createElement('p');
    notice.className = 'unresolved';
    notice.textContent = documentSession.unresolved.length + ' 条标记待重新定位';
    marks.appendChild(notice);
  }
  scheduleOutlineFollow();
}
function scheduleOutlineFollow() {
  if (outlineFollowFrame !== null || navigationTab !== 'outline' || !settings.sidebar || settings.focus) return;
  outlineFollowFrame = requestAnimationFrame(() => { outlineFollowFrame = null; followOutline(); });
}

let lastOutlineFollowState = null;

function followOutline() {
  if (navigationTab !== 'outline' || !settings.sidebar || settings.focus || workspaceBusy || !outlineEntries.length || outlineModel !== richEditor.parsed) return;
  const preferSource = settings.source && (!settings.rich || activePane === 'source');
  const pane = preferSource ? 'source' : settings.rich ? 'rich' : settings.source ? 'source' : null;
  if (!pane) return;
  if (pane === 'source' && !sourceEditor.ready) {
    let left = 0;
    let right = outlineEntries.length - 1;
    while (left < right) {
      const middle = Math.ceil((left + right) / 2);
      if (outlineEntries[middle].from <= selection.from) left = middle;
      else right = middle - 1;
    }
    const item = outlineItems[left];
    if (item && activeOutlineItem !== item) {
      activeOutlineItem?.removeAttribute('aria-current');
      activeOutlineItem = item;
      item.setAttribute('aria-current', 'location');
    }
    return;
  }
  const container = pane === 'rich' ? richEditor.container : sourceEditor.view.scrollDOM;
  const clientH = container.clientHeight;
  if (!clientH || !find('#outline').clientHeight) return;
  const scrollTop = container.scrollTop;
  const scrollHeight = container.scrollHeight;
  const isNav = Boolean(scrollSync?.navigating && scrollSync.anchor);
  const cursorKey = pane === 'source' ? selection.from : -1;
  if (
    !isNav &&
    lastOutlineFollowState &&
    lastOutlineFollowState.model === outlineModel &&
    lastOutlineFollowState.pane === pane &&
    lastOutlineFollowState.clientH === clientH &&
    lastOutlineFollowState.scrollHeight === scrollHeight &&
    lastOutlineFollowState.cursorKey === cursorKey &&
    Math.abs(lastOutlineFollowState.scrollTop - scrollTop) < 3
  ) {
    return;
  }
  lastOutlineFollowState = { model: outlineModel, pane, clientH, scrollHeight, scrollTop, cursorKey };
  let position;
  if (isNav) position = scrollSync.anchor.text ?? scrollSync.anchor.from ?? 0;
  else if (pane === 'source' && sourceEditor.view?.hasFocus) position = selection.from;
  else if (scrollTop > 0 && scrollTop + clientH >= container.scrollHeight - 2) position = documentSession.source.length;
  else if (pane === 'source') position = sourceEditor.topPosition;
  else {
    const range = richEditor.parsed.ranges[scrollSync.richTopIndex(32)];
    if (!range) return;
    position = range.from;
  }
  let left = 0;
  let right = outlineEntries.length - 1;
  while (left < right) {
    const middle = Math.ceil((left + right) / 2);
    if (outlineEntries[middle].from <= position) left = middle;
    else right = middle - 1;
  }
  const item = outlineItems[left];
  if (!item) return;
  const changed = activeOutlineItem !== item;
  if (changed) {
    activeOutlineItem?.removeAttribute('aria-current');
    activeOutlineItem = item;
    item.setAttribute('aria-current', 'location');
    const outline = find('#outline');
    const bounds = outline.getBoundingClientRect();
    const target = item.getBoundingClientRect();
    if (target.top < bounds.top + 8 || target.bottom > bounds.bottom - 8) outline.scrollTop += target.top - bounds.top - outline.clientHeight * .35;
  }
}
const JUMP_HISTORY_LIMIT = 40;
function captureJumpSnapshot() {
  return {
    from: Math.max(0, Math.min(selection.from, documentSession.source.length)),
    to: Math.max(0, Math.min(selection.to, documentSession.source.length)),
    richTop: find('#rich-editor')?.scrollTop || 0,
    sourceTop: sourceEditor?.view?.scrollDOM?.scrollTop || 0,
  };
}
function isMeaningfulJumpDifference(a, b) {
  if (!a || !b) return false;
  if (Math.abs((a.from || 0) - (b.from || 0)) >= 20) return true;
  if (Math.abs((a.richTop || 0) - (b.richTop || 0)) >= 48) return true;
  if (Math.abs((a.sourceTop || 0) - (b.sourceTop || 0)) >= 48) return true;
  return false;
}
function updateJumpHistoryButtons() {
  const backBtn = find('#jump-back-button');
  const fwdBtn = find('#jump-forward-button');
  if (backBtn) {
    backBtn.disabled = jumpHistoryBack.length === 0;
    backBtn.title = jumpHistoryBack.length > 0 ? `后退到跳转前位置 (Alt+←，共 ${jumpHistoryBack.length} 步)` : '暂无可后退的跳转记录 (Alt+←)';
  }
  if (fwdBtn) {
    fwdBtn.disabled = jumpHistoryForward.length === 0;
    fwdBtn.title = jumpHistoryForward.length > 0 ? `前进到跳转后位置 (Alt+→，共 ${jumpHistoryForward.length} 步)` : '暂无可前进的跳转记录 (Alt+→)';
  }
}
function recordJumpCheckpoint(snapshot = captureJumpSnapshot()) {
  if (jumpRestoring || !snapshot) return;
  const last = jumpHistoryBack[jumpHistoryBack.length - 1];
  if (last && !isMeaningfulJumpDifference(last, snapshot)) return;
  jumpHistoryBack.push(snapshot);
  if (jumpHistoryBack.length > JUMP_HISTORY_LIMIT) jumpHistoryBack.shift();
  jumpHistoryForward = [];
  updateJumpHistoryButtons();
}
function resetJumpHistory() {
  jumpHistoryBack = [];
  jumpHistoryForward = [];
  updateJumpHistoryButtons();
}
function applyJumpSnapshot(snap) {
  if (!snap) return;
  jumpRestoring = true;
  try {
    readingRestoreRequest++;
    if (readingTracker) { readingTracker.suspended = false; readingTracker.intent(); }
    richEditor.flush();
    scrollSync?.reset();
    const docLen = documentSession.source.length;
    const from = Math.max(0, Math.min(snap.from ?? 0, docLen));
    const to = Math.max(0, Math.min(snap.to ?? from, docLen));
    selection = { from, to };
    if (settings.source) sourceEditor.reveal(from, to, false);
    if (settings.rich) richEditor.reveal(from, to, true, false);
    const richEl = find('#rich-editor');
    if (richEl && Number.isFinite(snap.richTop)) richEl.scrollTop = snap.richTop;
    if (sourceEditor?.view?.scrollDOM && Number.isFinite(snap.sourceTop)) sourceEditor.view.scrollDOM.scrollTop = snap.sourceTop;
    scrollSync?.reset();
    requestAnimationFrame(() => {
      if (richEl && Number.isFinite(snap.richTop)) richEl.scrollTop = snap.richTop;
      if (sourceEditor?.view?.scrollDOM && Number.isFinite(snap.sourceTop)) sourceEditor.view.scrollDOM.scrollTop = snap.sourceTop;
      scrollSync?.reset();
      scheduleOutlineFollow();
      scheduleReadingProgressUpdate();
    });
    readingTracker?.moved();
    scheduleOutlineFollow();
  } finally {
    jumpRestoring = false;
  }
}
function navigateJumpHistory(direction) {
  if (direction < 0) {
    if (!jumpHistoryBack.length) return false;
    const current = captureJumpSnapshot();
    const target = jumpHistoryBack.pop();
    jumpHistoryForward.push(current);
    if (jumpHistoryForward.length > JUMP_HISTORY_LIMIT) jumpHistoryForward.shift();
    applyJumpSnapshot(target);
    updateJumpHistoryButtons();
    return true;
  }
  if (!jumpHistoryForward.length) return false;
  const current = captureJumpSnapshot();
  const target = jumpHistoryForward.pop();
  jumpHistoryBack.push(current);
  if (jumpHistoryBack.length > JUMP_HISTORY_LIMIT) jumpHistoryBack.shift();
  applyJumpSnapshot(target);
  updateJumpHistoryButtons();
  return true;
}
function reveal(from, to = from) {
  const beforeJump = !jumpRestoring ? captureJumpSnapshot() : null;
  readingRestoreRequest++;
  if (readingTracker) { readingTracker.suspended = false; readingTracker.intent(); }
  richEditor.flush();
  selection = { from, to };
  if (settings.source) sourceEditor.reveal(from, to, false);
  if (settings.rich) richEditor.reveal(from, to, true, false);
  scrollSync?.navigate(from);
  if (beforeJump && !jumpRestoring) {
    const afterJump = captureJumpSnapshot();
    if (isMeaningfulJumpDifference(beforeJump, afterJump)) {
      recordJumpCheckpoint(beforeJump);
    }
  }
  readingTracker?.moved();
  scheduleOutlineFollow();
}
function synchronizeScroll(pane) {
  scrollSync?.scroll(pane);
  readingTracker?.moved();
  scheduleReadingProgressUpdate();
  if (pane === 'rich' || !settings.rich || activePane === pane) scheduleOutlineFollow();
}
function sidebarLimits() {
  const sidebar = find('.sidebar');
  const minimum = parseFloat(getComputedStyle(sidebar).minWidth) || 226;
  const body = find('.app-body');
  const style = getComputedStyle(body);
  const available = body.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - (parseFloat(style.columnGap) || 0);
  return { minimum, maximum: Math.max(minimum, Math.min(640, available - 400)), enabled: innerWidth > 760 };
}

function applySidebarWidth(value = settings.sidebarWidth) {
  const limits = sidebarLimits();
  const requested = Number(value);
  const width = limits.enabled ? Math.round(Math.max(limits.minimum, Math.min(limits.maximum, Number.isFinite(requested) && requested > 0 ? requested : limits.minimum))) : limits.minimum;
  const sidebar = find('.sidebar');
  sidebar.style.width = width + 'px';
  sidebar.classList.toggle('sidebar-expanded', width > limits.minimum);
  const handle = find('#sidebar-resizer');
  handle.hidden = !limits.enabled;
  handle.setAttribute('aria-valuemin', String(limits.minimum));
  handle.setAttribute('aria-valuemax', String(limits.maximum));
  handle.setAttribute('aria-valuenow', String(width));
  handle.setAttribute('aria-valuetext', width + ' 像素');
  scrollSync?.refresh();
  scheduleOutlineFollow();
  return width;
}

function saveSidebarWidth(value) {
  settings.sidebarWidth = value;
  applySidebarWidth(value);
  call('settings', settings).catch(showError);
  scrollSync?.refresh();
}

const sidebarHandle = find('#sidebar-resizer');
sidebarHandle.addEventListener('pointerdown', event => {
  if (event.button !== 0 || !sidebarLimits().enabled || workspaceBusy || detaching || incomingTransfer) return;
  event.preventDefault();
  sidebarDrag = { pointerId: event.pointerId, startX: event.clientX, width: find('.sidebar').getBoundingClientRect().width, previous: settings.sidebarWidth, direction: settings.outlineSide === 'right' ? -1 : 1 };
  sidebarHandle.focus({ preventScroll: true });
  sidebarHandle.setPointerCapture(event.pointerId);
  document.body.classList.add('sidebar-sizing');
});
sidebarHandle.addEventListener('pointermove', event => {
  if (!sidebarDrag || sidebarDrag.pointerId !== event.pointerId) return;
  sidebarDrag.next = sidebarDrag.width + (event.clientX - sidebarDrag.startX) * sidebarDrag.direction;
  if (sidebarResizeFrame === null) sidebarResizeFrame = requestAnimationFrame(() => {
    sidebarResizeFrame = null;
    if (sidebarDrag) applySidebarWidth(sidebarDrag.next);
  });
});
function finishSidebarResize(cancelled = false) {
  if (!sidebarDrag) return;
  const drag = sidebarDrag; sidebarDrag = null;
  if (sidebarResizeFrame !== null) cancelAnimationFrame(sidebarResizeFrame);
  sidebarResizeFrame = null;
  document.body.classList.remove('sidebar-sizing');
  if (sidebarHandle.hasPointerCapture(drag.pointerId)) sidebarHandle.releasePointerCapture(drag.pointerId);
  if (cancelled) applySidebarWidth(drag.previous);
  else saveSidebarWidth(applySidebarWidth(drag.next ?? drag.width));
}
sidebarHandle.addEventListener('pointerup', () => finishSidebarResize());
sidebarHandle.addEventListener('pointercancel', () => finishSidebarResize(true));
sidebarHandle.addEventListener('lostpointercapture', () => finishSidebarResize(true));
sidebarHandle.addEventListener('dblclick', () => saveSidebarWidth(0));
sidebarHandle.addEventListener('keydown', event => {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End', 'Escape'].includes(event.key)) return;
  event.preventDefault();
  if (event.key === 'Escape') { finishSidebarResize(true); return; }
  const limits = sidebarLimits();
  if (event.key === 'Home') saveSidebarWidth(0);
  else if (event.key === 'End') saveSidebarWidth(limits.maximum);
  else saveSidebarWidth(applySidebarWidth() + (event.key === 'ArrowRight' ? 20 : -20) * (settings.outlineSide === 'right' ? -1 : 1));
});
window.addEventListener('resize', () => {
  applySidebarWidth(sidebarDrag ? sidebarDrag.next ?? sidebarDrag.width : settings.sidebarWidth);
  scheduleReadingProgressUpdate();
  if (!find('#table-tools').hidden) requestAnimationFrame(syncTableToolsState);
});
function applySettings(persist = true) {
  if (!interfaceThemes[settings.interfaceTheme]) settings.interfaceTheme = 'jade';
  const shell = interfaceThemes[settings.interfaceTheme];
  document.documentElement.dataset.interfaceTheme = settings.interfaceTheme;
  const isDarkUi = shell.family === 'dark';
  document.documentElement.dataset.uiMode = isDarkUi ? 'dark' : 'light';
  const brandLogoSrc = isDarkUi ? '/inklet-dark.png?v=transparent-20261009' : '/inklet.png?v=transparent-20261009';
  for (const logoEl of document.querySelectorAll('.brand-logo, .about-product img, .update-brand-icon')) {
    if (logoEl.getAttribute('src') !== brandLogoSrc) logoEl.setAttribute('src', brandLogoSrc);
  }
  const faviconEl = document.querySelector('link[rel="icon"]');
  if (faviconEl && faviconEl.getAttribute('href') !== brandLogoSrc) faviconEl.setAttribute('href', brandLogoSrc);
  for (const token of ['base', 'secondary', 'ink', 'muted', 'accent']) document.documentElement.style.setProperty('--ui-' + token, shell[token]);
  find('#interface-family-input').value = shell.family;
  for (const option of document.querySelectorAll('[data-interface-theme]')) {
    if (option === document.documentElement) continue;
    option.setAttribute('aria-pressed', String(option.dataset.interfaceTheme === settings.interfaceTheme));
    option.hidden = interfaceThemes[option.dataset.interfaceTheme].family !== shell.family;
  }
  const sourceBackground = themes[settings.leftTheme] || themes.white;
  const readingBackground = themes[settings.rightTheme] || themes.white;
  find('#diagram-viewport').dataset.paperMode = readingBackground.family === 'dark' ? 'dark' : 'light';
  find('#diagram-viewport').style.backgroundColor = readingBackground.value;
  for (const [selector, theme] of [['.source-pane', sourceBackground], ['.rich-pane', readingBackground]]) {
    const pane = find(selector);
    pane.dataset.paperMode = theme.family === 'dark' ? 'dark' : 'light';
    for (const [token, value] of Object.entries({ bg: theme.value, ink: theme.ink || '#303831', muted: theme.muted || '#77847b', accent: theme.accent || '#286d5a' })) pane.style.setProperty('--pane-' + token, value);
  }
  find('#source-family-input').value = sourceBackground.family;
  find('#reader-family-input').value = readingBackground.family;
  document.documentElement.style.setProperty('--source-bg', sourceBackground.value);
  document.documentElement.style.setProperty('--reader-bg', readingBackground.value);
  document.documentElement.style.setProperty('--reading-size', Math.max(14, Math.min(24, settings.fontSize)) + 'px');
  settings.readingFont = readingFonts[settings.readingFont] ? settings.readingFont : 'book';
  settings.headingFont = settings.headingFont === 'inherit' || readingFonts[settings.headingFont] ? settings.headingFont : 'inherit';
  settings.tableFont = settings.tableFont === 'inherit' || readingFonts[settings.tableFont] ? settings.tableFont : 'sans';
  settings.quoteFont = settings.quoteFont === 'inherit' || readingFonts[settings.quoteFont] ? settings.quoteFont : 'sans';
  settings.codeFont = readingFonts[settings.codeFont] ? settings.codeFont : 'mono';
  const resolvedReadingFont = readingFonts[settings.readingFont];
  document.documentElement.style.setProperty('--reading-font', resolvedReadingFont);
  if (settings.headingFont === 'inherit') document.documentElement.style.removeProperty('--heading-font');
  else document.documentElement.style.setProperty('--heading-font', readingFonts[settings.headingFont]);
  if (settings.tableFont === 'inherit') document.documentElement.style.removeProperty('--table-font');
  else document.documentElement.style.setProperty('--table-font', readingFonts[settings.tableFont]);
  document.documentElement.style.setProperty('--quote-font', settings.quoteFont === 'inherit' ? resolvedReadingFont : readingFonts[settings.quoteFont]);
  document.documentElement.style.setProperty('--code-font', readingFonts[settings.codeFont]);
  document.documentElement.style.setProperty('--reading-line-height', Math.max(1.6, Math.min(2.6, Number(settings.lineHeight) || 2.05)));
  document.documentElement.style.setProperty('--reading-paragraph-gap', Math.max(0.5, Math.min(1.6, Number(settings.paragraphGap) || 1)) + 'em');
  const clampedReadingWidth = Math.max(520, Math.min(1920, Number(settings.readingWidth) || 720));
  const fullWidth = settings.readingFullWidth === true;
  document.documentElement.style.setProperty('--reading-width', fullWidth ? '100%' : clampedReadingWidth + 'px');
  find('.rich-pane').dataset.fullWidth = String(fullWidth);
  find('.source-pane').dataset.paper = String(sourceBackground.paper && settings.paperTexture !== false);
  find('.rich-pane').dataset.paper = String(readingBackground.paper && settings.paperTexture !== false);
  document.body.classList.toggle('hide-sidebar', !settings.sidebar || settings.focus);
  find('.app-body').dataset.outlineSide = settings.outlineSide === 'right' ? 'right' : 'left';
  find('#outline-side-input').value = settings.outlineSide === 'right' ? 'right' : 'left';
  const outlineWrap = settings.outlineWrap !== false;
  find('#outline-wrap-input').checked = outlineWrap;
  find('.sidebar').dataset.outlineWrap = String(outlineWrap);
  applySidebarWidth();
  document.body.classList.toggle('focus-mode', settings.focus);
  document.body.classList.toggle('focus-spotlight', Boolean(settings.focus && settings.focusSpotlight));
  const compactToolbar = Boolean(settings.toolbarCompact);
  const toolbarEl = find('.toolbar');
  const compactBtn = find('[data-action="toggle-toolbar-compact"]');
  const compactLabel = find('#toolbar-compact-label');
  if (toolbarEl) toolbarEl.classList.toggle('toolbar-compact', compactToolbar);
  if (compactBtn) {
    compactBtn.classList.toggle('active', compactToolbar);
    compactBtn.setAttribute('aria-pressed', String(compactToolbar));
  }
  if (compactLabel) compactLabel.textContent = compactToolbar ? '展开排版栏' : '精简';
  find('.source-pane').hidden = !settings.source;
  find('.rich-pane').hidden = !settings.rich;
  find('#splitter').hidden = !(settings.source && settings.rich);
  find('#workspace').classList.toggle('one-pane', !(settings.source && settings.rich));
  find('#empty-workspace').hidden = settings.source || settings.rich;
  if (!find('#table-tools')?.hidden) {
    requestAnimationFrame(syncTableToolsState);
  }
  const viewMode = settings.source && settings.rich ? 'split' : settings.source ? 'source' : settings.rich ? 'rich' : 'empty';
  for (const action of ['focus', 'typewriter']) {
    const target = find('.view-tools [data-action="' + action + '"]');
    target.classList.toggle('active', settings[action]);
    target.setAttribute('aria-pressed', String(settings[action]));
  }
  for (const [action, mode] of [['source', 'source'], ['view-split', 'split'], ['rich', 'rich']]) {
    const target = find('.view-tools [data-action="' + action + '"]');
    if (target) {
      const isActive = viewMode === mode;
      target.classList.toggle('active', isActive);
      target.setAttribute('aria-pressed', String(isActive));
    }
  }
  const segmentGroup = find('.view-segment-group');
  if (segmentGroup) {
    segmentGroup.dataset.viewMode = viewMode;
  }
  for (const target of document.querySelectorAll('[data-theme]')) {
    const active = settings[target.dataset.themeSide] === target.dataset.theme;
    const selectedTheme = themes[settings[target.dataset.themeSide]] || themes.white;
    target.hidden = themes[target.dataset.theme].family !== selectedTheme.family;
    target.classList.toggle('active', active);
    target.setAttribute('aria-pressed', String(active));
  }
  find('#font-input').value = settings.fontSize;
  find('#font-output').textContent = settings.fontSize + ' px';
  find('#font-size').textContent = settings.fontSize;
  find('#reading-font-input').value = settings.readingFont;
  find('#heading-font-input').value = settings.headingFont;
  find('#table-font-input').value = settings.tableFont;
  find('#quote-font-input').value = settings.quoteFont;
  find('#code-font-input').value = settings.codeFont;
  for (const presetBtn of document.querySelectorAll('[data-font-preset]')) {
    const preset = fontPresets[presetBtn.dataset.fontPreset];
    const matched = !!preset && ['readingFont', 'headingFont', 'tableFont', 'quoteFont', 'codeFont'].every(key => settings[key] === preset[key]);
    presetBtn.classList.toggle('active', matched);
    presetBtn.setAttribute('aria-pressed', String(matched));
  }
  find('#line-height-input').value = settings.lineHeight;
  find('#line-height-output').textContent = Number(settings.lineHeight).toFixed(2) + ' 倍';
  find('#paragraph-gap-input').value = settings.paragraphGap;
  find('#paragraph-gap-output').textContent = Number(settings.paragraphGap).toFixed(1) + ' 倍';
  find('#reading-width-input').value = clampedReadingWidth;
  find('#reading-width-output').textContent = fullWidth ? '铺满窗口' : clampedReadingWidth + ' px';
  find('#reading-full-width-input').checked = fullWidth;
  find('#paper-input').checked = settings.paperTexture !== false;
  find('#opacity-input').value = settings.opacity * 100;
  find('#opacity-output').textContent = Math.round(settings.opacity * 100) + '%';
  find('#sync-input').checked = settings.syncScroll;
  find('#restore-reading-input').checked = settings.restoreReadingPosition === true;
  find('#search-results-input').checked = settings.searchResults === true;
  find('#ctrl-wheel-input').checked = settings.ctrlWheelZoom !== false;
  find('#separate-windows-input').checked = settings.separateWindows === true;
  find('#separate-windows-setting').hidden = !multipleWindows;
  find('#detach-file-button').hidden = !multipleWindows;
  if (find('#source-line-numbers-input')) find('#source-line-numbers-input').checked = settings.sourceLineNumbers !== false;
  if (find('#source-spellcheck-input')) find('#source-spellcheck-input').checked = settings.sourceSpellcheck === true;
  if (find('#focus-spotlight-input')) find('#focus-spotlight-input').checked = settings.focusSpotlight === true;
  if (find('#reading-progress-input')) find('#reading-progress-input').checked = settings.showReadingProgress !== false;
  find('#compress-input').checked = settings.compress;
  find('#embed-images-input').checked = settings.embedImages === true;
  settings.imageFolderMode = ['inklet', 'assets', 'doc-assets'].includes(settings.imageFolderMode) ? settings.imageFolderMode : 'inklet';
  if (find('#image-folder-input')) find('#image-folder-input').value = settings.imageFolderMode;
  settings.exportPageSize = ['A4', 'Letter', 'A3', 'B5'].includes(settings.exportPageSize) ? settings.exportPageSize : 'A4';
  settings.exportOrientation = settings.exportOrientation === 'landscape' ? 'landscape' : 'portrait';
  settings.exportMargins = ['narrow', 'normal', 'wide'].includes(settings.exportMargins) ? settings.exportMargins : 'normal';
  if (find('#export-page-size')) find('#export-page-size').value = settings.exportPageSize;
  if (find('#export-orientation')) find('#export-orientation').value = settings.exportOrientation;
  if (find('#export-margins')) find('#export-margins').value = settings.exportMargins;
  if (find('#export-header-footer')) find('#export-header-footer').checked = settings.exportHeaderFooter === true;
  if (find('#export-auto-toc')) find('#export-auto-toc').checked = settings.exportAutoToc === true;
  if (find('#export-include-highlights')) find('#export-include-highlights').checked = settings.exportIncludeHighlights !== false;
  if (find('#export-include-highlight-summary')) find('#export-include-highlight-summary').checked = settings.exportIncludeHighlightSummary === true;
  if (find('#auto-update-input')) find('#auto-update-input').checked = settings.autoCheckUpdate !== false;
  settings.speechVoice = normalizeSpeechVoice(settings.speechVoice);
  settings.speechRate = normalizeSpeechRate(settings.speechRate);
  settings.speechPitch = normalizeSpeechPitch(settings.speechPitch);
  settings.speechStopMode = speechStopModes.some(([id]) => id === settings.speechStopMode) ? settings.speechStopMode : 'continuous';
  settings.speechSkipCode = settings.speechSkipCode !== false;
  settings.speechProvider = settings.speechProvider === 'openai' ? 'openai' : 'edge';
  find('#speech-provider-input').value = settings.speechProvider;
  find('#speech-custom-fields').hidden = settings.speechProvider !== 'openai';
  find('#speech-endpoint-input').value = settings.speechEndpoint || '';
  find('#speech-model-input').value = settings.speechModel || 'tts-1';
  find('#speech-custom-voice-input').value = settings.speechCustomVoice || 'alloy';
  find('#speech-api-key-input').value = settings.speechApiKey || '';
  const setMeta = (key, text) => { const el = find(`[data-accordion-meta="${key}"]`); if (el) el.textContent = text; };
  setMeta('appearance', `${shell.name} · ${readingBackground.name}`);
  setMeta('typography', `${fontCategoryLabels[settings.readingFont] || '书卷宋体'} · ${settings.fontSize}px`);
  setMeta('behavior', `${settings.outlineSide === 'right' ? '右侧目录' : '左侧目录'} · ${settings.syncScroll ? '同步滚动' : '独立滚动'}`);
  setMeta('speech', `${settings.speechProvider === 'openai' ? '外接 TTS' : '神经语音'} · ${Number(settings.speechRate).toFixed(2).replace(/\.?0+$/, '')}x`);
  setMeta('code-colors', Object.keys(settings.codeColors || {}).length ? '已自定义配色' : '默认配色');
  find('#speech-voice-input').value = settings.speechVoice;
  find('#speech-bar-voice').value = settings.speechVoice;
  find('#speech-pitch-input').value = settings.speechPitch;
  find('#speech-bar-pitch').value = settings.speechPitch;
  find('#speech-stop-mode-input').value = settings.speechStopMode;
  find('#speech-bar-stop-mode').value = settings.speechStopMode;
  find('#speech-skip-code-input').checked = settings.speechSkipCode;
  find('#speech-rate-input').value = settings.speechRate;
  find('#speech-rate-output').textContent = Number(settings.speechRate).toFixed(2) + ' 倍';
  const rateSelect = find('#speech-bar-rate');
  const rateString = String(settings.speechRate);
  if (![...rateSelect.options].some(opt => opt.value === rateString)) {
    rateSelect.add(new Option(Number(settings.speechRate).toFixed(2).replace(/\.?0+$/, '') + 'x', rateString));
  }
  rateSelect.value = rateString;
  const palette = codePalette(codeColorScope, settings.codeColors || {});
  for (const input of document.querySelectorAll('[data-code-color]')) input.value = palette[input.dataset.codeColor];
  if (settings.source && !sourceEditor.ready) {
    sourceEditor.ensureLoaded().then(editor => {
      if (!editor) return;
      editor.view?.requestMeasure?.();
      scrollSync?.refresh();
      scheduleOutlineFollow();
    }).catch(showError);
  }
  sourceEditor.refresh(); richEditor.refresh();
  if (settings.source && sourceEditor.ready) sourceEditor.view?.requestMeasure?.();
  for (const item of richEditor.tables.entries.values()) {
    if (item.active && item.tableView && item.dom.isConnected) richEditor.tables.fitColumns(item);
  }
  renderSearchResults();
  if (!find('#table-tools').hidden) requestAnimationFrame(syncTableToolsState);
  scrollSync?.refresh();
  scheduleOutlineFollow();
  scheduleReadingProgressUpdate();
  try {
    localStorage.setItem('inklet:boot-settings', JSON.stringify({
      source: settings.source,
      rich: settings.rich,
      sidebar: settings.sidebar,
      outlineSide: settings.outlineSide,
      sidebarWidth: settings.sidebarWidth,
      toolbarCompact: Boolean(settings.toolbarCompact),
      interfaceTheme: settings.interfaceTheme,
      leftTheme: settings.leftTheme,
      rightTheme: settings.rightTheme,
      paperTexture: settings.paperTexture,
      fontSize: settings.fontSize,
      readingWidth: settings.readingWidth,
      readingFullWidth: settings.readingFullWidth,
    }));
  } catch {}
  if (persist) call('settings', settings).catch(showError);
}
async function confirmDiscard() {
  if (!dirty()) return true;
  return await new Promise(resolve => {
    const content = find('#edit-content');
    content.innerHTML = '<p>当前文档有未保存的修改。</p><div class="confirm-actions"><button type="button" class="primary-command" id="confirm-save">保存并继续</button><button type="button" class="small-command" id="confirm-discard">放弃修改</button></div>';
    find('#edit-title').textContent = '未保存的修改';
    find('#edit-form .dialog-footer').hidden = true;
    const dialog = find('#edit-dialog');
    let settled = false;
    const finish = value => { if (!settled) { settled = true; dialog.close(); resolve(value); } };
    find('#confirm-save').onclick = async () => { if (await save()) finish(true); };
    find('#confirm-discard').onclick = () => finish(true);
    dialog.addEventListener('close', () => { finish(false); find('#edit-form .dialog-footer').hidden = false; }, { once: true });
    dialog.showModal();
  });
}
async function loadDocument(data, restored = false) {
  speechController.stop();
  await readingTracker?.flush().catch(() => {});
  find('#image-access').hidden = true;
  externalSnapshot = null;
  find('#external-change').hidden = true;
  clearTimeout(searchTimer);
  cancelScheduledOutline();
  cancelScheduledWordCount();
  recoveryWriter?.reset();
  selectDocument(recoveryDocumentId);
  richEditor.pending = undefined;
  documentSession.source = data.text || '';
  documentSession.revision++;
  savedRevision = restored ? -1 : documentSession.revision;
  const annotations = restoreHighlights(documentSession.source, data.annotations?.marks, !!data.hash && data.annotations?.textHash === data.hash);
  documentSession.highlights = annotations.highlights;
  documentSession.unresolved = annotations.unresolved;
  documentSession.past = []; documentSession.future = [];
  documentInfo = { name: data.name || '未命名.md', path: data.path || null, hash: data.hash || null, ...(data.readingPosition !== undefined ? { readingPosition: data.readingPosition } : {}) };
  selection = { from: 0, to: 0 };
  outlineStateLoadedKey = '';
  lastOutlineStructureKey = null;
  bookmarksLoadedKey = '';
  resetJumpHistory();
  sourceEditor.setText(documentSession.source);
  richEditor.load(documentSession.source);
  results = []; paintedResults = []; totalResults = 0; resultsRevision = -1; selectedResult = -1; searchCursor = null; pendingSearchStep = 0; searchId++;
  searchWorker?.postMessage({ type: 'document', source: documentSession.source, revision: documentSession.revision });
  find('#selection-tools').hidden = true;
  sourceEditor.view.scrollDOM.scrollTop = 0;
  find('#rich-editor').scrollTop = 0;
  updateStatus(); updateNavigation(); scheduleReadingProgressUpdate();
  if (!find('#search-panel').hidden) scheduleSearch();
  if (restored) recoveryWriter?.schedule();
  if (data.historyWarning) toast(data.historyWarning, true);
  await initializeReadingPosition(!restored);
  scheduleReadingProgressUpdate();
}
function confirmImageSave(issues) {
  const dialog = find('#save-images-dialog');
  const list = find('#save-image-issues'); list.replaceChildren();
  for (const issue of issues) {
    const item = document.createElement('li');
    item.textContent = (issue.alt ? issue.alt + '：' : '') + issue.displayPath + '；' + issue.message;
    list.append(item);
  }
  dialog.returnValue = '';
  return new Promise(resolve => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'save'), { once: true });
    dialog.showModal();
  });
}
async function save(saveAs = false) {
  if (saving || externalRefreshBusy) return false;
  saving = true; updateStatus();
  let revision = documentSession.revision;
  let prepared;
  let relocated;
  const originalSelection = { ...selection };
  const wasInert = find('#workspace').inert;
  try {
    await readingTracker.flush().catch(() => {});
    await recoveryWriter?.flush().catch(() => {});
    richEditor.flush();
    revision = documentSession.revision;
    const savingSession = documentSession;
    const source = documentSession.source;
    let text = source;
    let annotations = annotationPayload();
    const resources = [];
    richEditor.parsed.doc.descendants(node => { if (node.type.name === 'image' && !isImagePlaceholder(node.attrs.src)) resources.push(node.attrs.src); });
    if (settings.embedImages === true) {
      embeddingSave = true; find('#workspace').inert = true; find('#selection-tools').hidden = true; document.activeElement?.blur();
      const { embedDocumentImages } = await import('./embedded-images.js');
      const { prepareEmbeddedAsset } = await import('./export-document.js');
      prepared = await embedDocumentImages(source, { readAsset: path => call('readAsset', { path }), convertAsset: prepareEmbeddedAsset, allowMissingImages: true });
      if (savingSession !== documentSession || revision !== documentSession.revision) throw new Error('文档已变化，请重新保存，未写入旧的转换结果。');
      if (prepared.issues.length && !await confirmImageSave(prepared.issues)) return false;
      if (savingSession !== documentSession || revision !== documentSession.revision) throw new Error('确认期间文档已变化，请重新保存，未写入旧的转换结果。');
      text = prepared.source;
      if (prepared.changes.length) {
        relocated = restoreHighlights(text, serializeHighlights(source, documentSession.highlights));
        relocated.unresolved.push(...documentSession.unresolved);
        annotations = { version: 1, marks: [...serializeHighlights(text, relocated.highlights), ...relocated.unresolved] };
      }
    }
    const result = await call('save', { text, name: documentInfo.name, hash: documentInfo.hash, annotations, resources: prepared ? [] : resources, saveAs });
    if (!result) return false;
    const oldPath = documentInfo.path;
    documentInfo = { ...documentInfo, ...result };
    if (prepared?.changes.length && revision === documentSession.revision) {
      documentSession.replaceBatch(prepared.changes, relocated);
      revision = documentSession.revision;
      sourceEditor.setText(documentSession.source); richEditor.load(documentSession.source);
      const mapPosition = position => {
        let offset = 0;
        for (const change of prepared.changes) {
          if (position < change.from) break;
          if (position <= change.to) return change.from + offset + (position === change.to ? change.insert.length : Math.min(position - change.from, change.insert.length));
          offset += change.insert.length - (change.to - change.from);
        }
        return Math.min(position + offset, documentSession.source.length);
      };
      selection = { from: mapPosition(originalSelection.from), to: mapPosition(originalSelection.to) };
      sourceEditor.view.dispatch({ selection: { anchor: selection.from, head: selection.to } });
      richEditor.reveal(selection.from, selection.to, true, false);
      searchId++; results = []; paintedResults = []; totalResults = 0; resultsRevision = -1;
      searchWorker?.postMessage({ type: 'document', source: documentSession.source, revision: documentSession.revision });
      updateNavigation();
      if (!find('#search-panel').hidden) scheduleSearch();
    }
    savedRevision = revision;
    if (oldPath !== result.path) { externalSnapshot = null; find('#external-change').hidden = true; }
    if (oldPath !== result.path) richEditor.load(documentSession.source);
    if (oldPath !== result.path) await initializeReadingPosition(false);
    recoveryWriter?.reset();
    if (dirty()) recoveryWriter?.schedule();
    toast(prepared?.issues.length ? '正文已保存，未能内嵌的图片已保留原引用。' : prepared?.images ? '已保存为内嵌图片的 MD。' : '已保存到本地');
    return true;
  } catch (error) { showError(error); return false; }
  finally { saving = false; embeddingSave = false; find('#workspace').inert = wasInert; updateStatus(); resumeDocumentSwitch(); }
}
async function newDocument() {
  if (workspaceEnabled) { if (await addOpenedDocuments(await call('new'))) { if (settings.rich) richEditor.focus(); else sourceEditor.focus(); } return; }
  if (!await confirmDiscard()) return;
  await call('new');
  await loadDocument({ text: '', name: '未命名.md' });
  if (settings.rich) richEditor.focus(); else sourceEditor.focus();
}
async function openDocument() {
  if (workspaceEnabled) { await addOpenedDocuments(await call('open')); return; }
  if (!await confirmDiscard()) return;
  const data = await call('open');
  if (data) await loadDocument(data);
}

function showExternalChange(message) {
  find('#external-change-message').textContent = message;
  find('#external-change').hidden = false;
  find('[data-action="external-view"]').disabled = !externalSnapshot;
}

function queueExternalRefresh(delay = 200) {
  clearTimeout(externalTimer);
  externalTimer = setTimeout(() => refreshExternal().catch(showError), delay);
}

async function adoptExternal(data) {
  if (data.path !== documentInfo.path) return;
  const previous = documentSession.source;
  const previousSelection = { ...selection };
  const prevSourceScroll = sourceEditor.view.scrollDOM.scrollTop;
  const prevRichScroll = find('#rich-editor').scrollTop;
  const change = minimalChange(previous, data.text || '');
  const map = position => position <= change.from ? position : position >= change.to ? position + change.insert.length - (change.to - change.from) : change.from;
  const marks = serializeHighlights(previous, documentSession.highlights);
  const restored = restoreHighlights(data.text || '', data.annotations?.marks || marks, !!data.hash && data.annotations?.textHash === data.hash);

  // Zero-jank in-place hot reload without scrollTop reset
  externalSnapshot = null;
  find('#external-change').hidden = true;
  recoveryWriter?.reset();
  richEditor.pending = undefined;
  documentSession.source = data.text || '';
  documentSession.revision++;
  savedRevision = documentSession.revision;
  documentSession.highlights = restored.highlights;
  documentSession.unresolved = restored.unresolved;
  documentInfo = { ...documentInfo, name: data.name || documentInfo.name, path: data.path, hash: data.hash || documentInfo.hash };
  selection = { from: map(previousSelection.from), to: map(previousSelection.to) };
  if (change.from !== change.to || change.insert.length > 0) {
    sourceEditor.replace(change);
    richEditor.load(documentSession.source);
  }
  sourceEditor.refresh();
  richEditor.refresh();
  sourceEditor.view.scrollDOM.scrollTop = prevSourceScroll;
  find('#rich-editor').scrollTop = prevRichScroll;
  searchWorker?.postMessage({ type: 'document', source: documentSession.source, revision: documentSession.revision });

  const accepted = await call('acceptExternal', { path: data.path, stamp: data.stamp });
  if (data.path !== documentInfo.path) return;
  if (!accepted) { showExternalChange('磁盘版本确认失败，当前内容已保留，可另存后重试。'); return; }
  readOnlyRecovery = null;
  const nowStr = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).format(new Date());
  lastExternalSyncLabel = `热重载已同步 ${nowStr}`;
  updateStatus(); updateNavigation();
  if (!find('#search-panel').hidden && find('#search-input').value) scheduleSearch(true);
}

async function refreshExternal() {
  if (!documentInfo.path || !desktop) return;
  if (incomingTransfer || detaching || draggingFile || externalRefreshBusy || saving || composing || workspaceBusy || closingWorkspace || document.querySelector('dialog[open]') || exportController) {
    externalRefreshQueued = true;
    queueExternalRefresh(700);
    return;
  }
  externalRefreshBusy = true;
  externalRefreshQueued = false;
  const path = documentInfo.path;
  const revision = documentSession.revision;
  try {
    richEditor.flush();
    const data = await call('readExternal', { path });
    if (path !== documentInfo.path) return;
    externalRetry = 0;
    if (!data) { externalSnapshot = null; find('#external-change').hidden = true; return; }
    externalSnapshot = data;
    if (workspace.active) workspace.active.changedExternally = false;
    if (dirty() || readOnlyRecovery || composing || revision !== documentSession.revision || document.querySelector('dialog[open]')) {
      showExternalChange(readOnlyRecovery ? '仍有未处理的恢复草稿，已保留当前内容。' : '磁盘内容已更新，当前有未保存修改。');
      return;
    }
    await adoptExternal(data);
  } catch (error) {
    if (path !== documentInfo.path) return;
    if (++externalRetry <= 3) { queueExternalRefresh(650); return; }
    externalSnapshot = null;
    showExternalChange('磁盘文件暂时无法读取，当前内容已保留。' + error.message);
  } finally {
    externalRefreshBusy = false;
    if (externalRefreshQueued) queueExternalRefresh(400);
    resumeDocumentSwitch();
  }
}
let activeHistoryTab = 'recent';
let selectedSnapshotId = null;
let selectedSnapshotContent = null;
let snapshotOnlyChangesMode = false;
let currentDiagramCode = '';

async function openHistoryModal(initialTab = 'recent') {
  if (!find('#history-dialog').open) find('#history-dialog').showModal();
  await switchHistoryTab(initialTab);
}

async function switchHistoryTab(tabName) {
  activeHistoryTab = tabName === 'snapshots' ? 'snapshots' : 'recent';
  for (const tabBtn of document.querySelectorAll('[data-history-tab]')) {
    const isSelected = tabBtn.dataset.historyTab === activeHistoryTab;
    tabBtn.classList.toggle('active', isSelected);
    tabBtn.setAttribute('aria-selected', String(isSelected));
  }
  const recentList = find('#history-list');
  const snapshotPanel = find('#snapshot-panel');
  if (activeHistoryTab === 'recent') {
    snapshotPanel.hidden = true;
    recentList.hidden = false;
    await loadRecentHistoryList();
  } else {
    recentList.hidden = true;
    snapshotPanel.hidden = false;
    await loadDocumentSnapshotsList();
  }
}

async function showOpenHistory() {
  await openHistoryModal('recent');
}

async function loadRecentHistoryList() {
  const list = find('#history-list');
  list.replaceChildren();
  list.textContent = '正在读取...';
  find('#history-count').textContent = '';
  try {
    const entries = await call('history');
    list.replaceChildren();
    if (!entries.length) list.textContent = '暂无打开记录';
    const formatter = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'medium', hourCycle: 'h23' });
    for (const entry of entries) {
      const row = document.createElement('button');
      row.type = 'button'; row.className = 'history-entry'; row.title = entry.Path;
      const name = document.createElement('strong'); name.textContent = entry.Name;
      const path = document.createElement('span'); path.className = 'history-path'; path.textContent = entry.Path;
      const time = document.createElement('time'); time.dateTime = entry.OpenedAt; time.textContent = formatter.format(new Date(entry.OpenedAt));
      row.append(name, time, path);
      row.addEventListener('click', () => reopenHistory(entry.Id));
      list.append(row);
    }
    find('#history-count').textContent = entries.length + ' 条记录';
  } catch (error) { list.textContent = '历史记录读取失败。'; showError(error); }
}

async function loadDocumentSnapshotsList() {
  const listEl = find('#snapshot-list');
  const diffView = find('#snapshot-diff-view');
  const diffStats = find('#snapshot-diff-stats');
  const restoreBtn = find('#snapshot-restore-btn');
  const docLabel = find('#snapshot-doc-label');
  const hlBadge = find('#snapshot-highlights-badge');
  const hlPreview = find('#snapshot-highlights-preview');
  const viewModeBtn = find('#snapshot-view-mode-btn');
  selectedSnapshotId = null;
  selectedSnapshotContent = null;
  restoreBtn.hidden = true;
  if (hlBadge) hlBadge.hidden = true;
  if (hlPreview) {
    hlPreview.hidden = true;
    hlPreview.replaceChildren();
  }
  if (viewModeBtn) {
    viewModeBtn.setAttribute('aria-pressed', String(snapshotOnlyChangesMode));
    viewModeBtn.textContent = snapshotOnlyChangesMode ? '显示上下文' : '仅看差异行';
    viewModeBtn.classList.toggle('active', snapshotOnlyChangesMode);
  }
  diffStats.textContent = '';
  diffView.replaceChildren();
  docLabel.textContent = documentInfo.path ? `${documentInfo.name}` : `${documentInfo.name}（未保存草稿，保存后自动记录本地快照）`;
  listEl.replaceChildren();
  if (!documentInfo.path) {
    listEl.innerHTML = '<div class="snapshot-empty">请先将文档保存到本地磁盘，每次打开与保存将自动生成零污染压缩历史快照。</div>';
    find('#history-count').textContent = '0 个版本快照';
    return;
  }
  listEl.textContent = '正在读取快照...';
  try {
    const snapshots = (await call('snapshots', { path: documentInfo.path })) || [];
    listEl.replaceChildren();
    find('#history-count').textContent = `${snapshots.length} 个本地快照（最多保留 25 版）`;
    if (!snapshots.length) {
      listEl.innerHTML = '<div class="snapshot-empty">当前文档暂无历史快照，点击右上角「立即存点」或按 Ctrl+S 保存即可生成。</div>';
      return;
    }
    const formatter = new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
    snapshots.forEach((snap, idx) => {
      const snapId = snap.Id || snap.id;
      const snapLabel = snap.Label || snap.label || snap.Reason || '历史快照';
      const snapTime = snap.SavedAt || snap.savedAt || snap.CreatedAt || '';
      const snapChars = snap.Characters ?? snap.characters ?? 0;
      const snapLines = snap.Lines ?? snap.lines ?? 0;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'snapshot-item';
      btn.dataset.snapshotId = snapId;
      btn.setAttribute('role', 'option');
      const title = document.createElement('strong');
      title.textContent = snapLabel;
      const meta = document.createElement('span');
      meta.className = 'snapshot-item-meta';
      const dt = snapTime ? formatter.format(new Date(snapTime)) : '';
      meta.textContent = `${dt ? dt + ' · ' : ''}${snapChars.toLocaleString()} 字 · ${snapLines} 行`;
      btn.append(title, meta);
      btn.addEventListener('click', () => selectSnapshotItem(snapId));
      listEl.append(btn);
      if (idx === 0) selectSnapshotItem(snapId);
    });
  } catch (error) {
    listEl.textContent = '读取快照失败。';
    showError(error);
  }
}

function renderSelectedSnapshotDiff() {
  const diffView = find('#snapshot-diff-view');
  const diffStats = find('#snapshot-diff-stats');
  const restoreBtn = find('#snapshot-restore-btn');
  const hlBadge = find('#snapshot-highlights-badge');
  const hlPreview = find('#snapshot-highlights-preview');
  const viewModeBtn = find('#snapshot-view-mode-btn');
  if (!diffView || typeof selectedSnapshotContent !== 'string') return;
  if (viewModeBtn) {
    viewModeBtn.setAttribute('aria-pressed', String(snapshotOnlyChangesMode));
    viewModeBtn.textContent = snapshotOnlyChangesMode ? '显示上下文' : '仅看差异行';
    viewModeBtn.classList.toggle('active', snapshotOnlyChangesMode);
  }
  const serializedMarks = [
    ...serializeHighlights(documentSession.source, documentSession.highlights),
    ...documentSession.unresolved,
  ];
  if (hlBadge && hlPreview) {
    if (serializedMarks.length > 0) {
      const restored = restoreHighlights(selectedSnapshotContent, serializedMarks);
      const matchedCount = restored.highlights.length;
      hlBadge.hidden = false;
      hlBadge.textContent = `可回溯 ${matchedCount}/${serializedMarks.length} 处高亮`;
      hlBadge.title = `在此历史快照中可精确锚定 ${matchedCount} 处当前高亮标记（共 ${serializedMarks.length} 处）`;
      if (matchedCount > 0) {
        hlPreview.hidden = false;
        hlPreview.replaceChildren();
        const titleEl = document.createElement('span');
        titleEl.className = 'snapshot-hl-preview-label';
        titleEl.textContent = '快照内锚定高亮预览：';
        hlPreview.append(titleEl);
        for (const m of restored.highlights.slice(0, 6)) {
          const chip = document.createElement('span');
          chip.className = 'snapshot-hl-chip';
          chip.style.borderLeftColor = highlightColors[m.color] || highlightColors.yellow;
          const snip = selectedSnapshotContent.slice(m.from, m.to).replace(/\s+/g, ' ').trim().slice(0, 28);
          chip.textContent = `${snip}${m.note ? ` (${m.note.slice(0, 12)})` : ''}`;
          chip.title = `${swatchNames[m.color] || '高亮'}：${snip}${m.note ? ` · 批注：${m.note}` : ''}`;
          hlPreview.append(chip);
        }
      } else {
        hlPreview.hidden = true;
        hlPreview.replaceChildren();
      }
    } else {
      hlBadge.hidden = true;
      hlPreview.hidden = true;
      hlPreview.replaceChildren();
    }
  }
  const diff = computeLineDiff(selectedSnapshotContent, documentSession.source, snapshotOnlyChangesMode ? 0 : 2);
  diffView.replaceChildren();
  if (diff.identical) {
    diffStats.textContent = '与当前编辑器内容完全一致';
    restoreBtn.hidden = true;
    const same = document.createElement('div');
    same.className = 'snapshot-empty';
    same.textContent = '此快照与当前文档无任何行级差异。';
    diffView.append(same);
    return;
  }
  diffStats.innerHTML = `当前文档较此快照：<span class="diff-stat-add">+${diff.added} 行</span> <span class="diff-stat-del">-${diff.removed} 行</span>`;
  restoreBtn.hidden = false;
  for (const row of diff.rows) {
    const lineEl = document.createElement('div');
    if (row.type === 'skip') {
      lineEl.className = 'snapshot-diff-skip';
      lineEl.textContent = `⋯ 省略 ${row.skipped} 行未变动内容 ⋯`;
    } else {
      lineEl.className = `snapshot-diff-line diff-${row.type}`;
      const sign = row.type === 'add' ? '+' : row.type === 'remove' ? '-' : ' ';
      const num = row.lineNew ?? row.lineOld ?? '';
      const gutter = document.createElement('span');
      gutter.className = 'snapshot-diff-gutter';
      gutter.textContent = `${num} ${sign}`;
      const code = document.createElement('span');
      code.className = 'snapshot-diff-code';
      code.textContent = row.text || ' ';
      lineEl.append(gutter, code);
    }
    diffView.append(lineEl);
  }
}

function toggleSnapshotDiffViewMode() {
  snapshotOnlyChangesMode = !snapshotOnlyChangesMode;
  renderSelectedSnapshotDiff();
}

async function selectSnapshotItem(snapshotId) {
  selectedSnapshotId = snapshotId;
  for (const item of document.querySelectorAll('#snapshot-list .snapshot-item')) {
    const active = item.dataset.snapshotId === snapshotId;
    item.classList.toggle('active', active);
    item.setAttribute('aria-selected', String(active));
  }
  const diffView = find('#snapshot-diff-view');
  const restoreBtn = find('#snapshot-restore-btn');
  diffView.textContent = '正在比对差异...';
  try {
    const res = await call('readSnapshot', { path: documentInfo.path, id: snapshotId });
    if (selectedSnapshotId !== snapshotId) return;
    if (!res || typeof res.text !== 'string') {
      diffView.textContent = '快照内容不存在或已过期。';
      restoreBtn.hidden = true;
      return;
    }
    selectedSnapshotContent = res.text;
    renderSelectedSnapshotDiff();
  } catch (error) {
    diffView.textContent = '无法读取该快照。';
    showError(error);
  }
}

async function handleRecordManualSnapshot() {
  if (!documentInfo.path) {
    toast('请先保存文档到本地后再创建快照点', true);
    return;
  }
  richEditor.flush();
  await call('recordSnapshot', { path: documentInfo.path, text: documentSession.source, label: '手动存点' });
  toast('已创建当前文档快照点');
  await loadDocumentSnapshotsList();
}

function handleRestoreSelectedSnapshot() {
  if (typeof selectedSnapshotContent !== 'string') return;
  richEditor.flush();
  const diff = minimalChange(documentSession.source, selectedSnapshotContent);
  if (diff.from === diff.to && diff.insert.length === 0) {
    toast('当前内容已与该快照一致');
    return;
  }
  changeDocument(diff, 'command');
  find('#history-dialog').close();
  toast('已恢复至所选历史版本（可按 Ctrl+Z 撤销）');
}

let workspaceMarksFilterColor = 'all';
let workspaceMarksSearchQuery = '';
let cachedWorkspaceAnnotations = [];

function resolveBookmarksForDocumentKey(docPath, docId, docName) {
  const map = readBookmarksMap();
  const candidates = [docPath, docId, docName].filter(Boolean).map(v => String(v).replaceAll('\\', '/'));
  for (const key of candidates) {
    if (Array.isArray(map[key]) && map[key].length > 0) {
      return map[key].filter(b => b && typeof b.from === 'number');
    }
  }
  return [];
}

async function collectWorkspaceAnnotations() {
  richEditor.flush();
  captureDocumentState();
  ensureBookmarksLoadedForDocument();
  const entries = workspaceEntries();
  const docs = [];
  for (const entry of entries) {
    let source = '';
    let highlights = [];
    const isActive = entry.id === recoveryDocumentId;
    if (isActive) {
      source = documentSession.source;
      highlights = [...documentSession.highlights];
    } else if (entry.state?.session) {
      source = entry.state.session.source;
      highlights = [...entry.state.session.highlights];
    } else {
      try {
        const res = await call('readSession', { documentId: entry.id });
        if (res && typeof res.text === 'string') {
          source = res.text;
          const restored = restoreHighlights(res.text, res.annotations?.marks || []);
          highlights = restored.highlights || [];
        }
      } catch {}
    }
    const name = entry.info?.name || '未命名.md';
    const path = entry.info?.path || '';
    const bookmarks = isActive
      ? [...currentDocBookmarks]
      : resolveBookmarksForDocumentKey(path, entry.id, name);
    const headings = isActive
      ? outlineEntries
      : outlineOf(parseDocument(source));
    docs.push({
      id: entry.id,
      name,
      path,
      source,
      highlights,
      bookmarks,
      headings,
    });
  }
  cachedWorkspaceAnnotations = docs;
  return docs;
}

function getFilteredWorkspaceAnnotations(docs = cachedWorkspaceAnnotations) {
  const q = String(workspaceMarksSearchQuery || '').trim().toLowerCase();
  const colorFilter = workspaceMarksFilterColor || 'all';
  return docs.map(doc => {
    const docMatches = q && (doc.name.toLowerCase().includes(q) || doc.path.toLowerCase().includes(q));
    const filteredHighlights = (doc.highlights || []).filter(m => {
      if (colorFilter !== 'all' && m.color !== colorFilter) return false;
      if (!q || docMatches) return true;
      return matchesHighlightSearch(m, q, doc.source);
    });
    const filteredBookmarks = colorFilter === 'all'
      ? (doc.bookmarks || []).filter(bm => {
          if (!q || docMatches) return true;
          return matchesBookmarkSearch(bm, q, doc.headings);
        })
      : [];
    return {
      ...doc,
      highlights: filteredHighlights,
      bookmarks: filteredBookmarks,
    };
  }).filter(d => d.highlights.length > 0 || d.bookmarks.length > 0);
}

function renderWorkspaceMarksList() {
  const listEl = find('#workspace-marks-list');
  const countBadge = find('#workspace-marks-total-badge');
  const filterPillsEl = find('#workspace-marks-color-pills');
  const copyBtn = find('#workspace-marks-copy-md');
  if (!listEl) return;
  const allDocs = cachedWorkspaceAnnotations || [];
  let totalHighlights = 0;
  let totalBookmarks = 0;
  for (const d of allDocs) {
    totalHighlights += (d.highlights || []).length;
    totalBookmarks += (d.bookmarks || []).length;
  }
  const filteredDocs = getFilteredWorkspaceAnnotations(allDocs);
  let shownHighlights = 0;
  let shownBookmarks = 0;
  for (const d of filteredDocs) {
    shownHighlights += d.highlights.length;
    shownBookmarks += d.bookmarks.length;
  }
  if (countBadge) {
    countBadge.textContent = `${ filteredDocs.length } 篇文档 · ${ shownHighlights + shownBookmarks } 处标记`;
  }
  if (copyBtn) {
    copyBtn.disabled = shownHighlights === 0 && shownBookmarks === 0;
  }
  if (filterPillsEl) {
    filterPillsEl.replaceChildren();
    const allPill = document.createElement('button');
    allPill.type = 'button';
    allPill.className = workspaceMarksFilterColor === 'all' ? 'highlight-filter-pill active' : 'highlight-filter-pill';
    allPill.dataset.wsHighlightFilter = 'all';
    allPill.textContent = `全部 (${totalHighlights + totalBookmarks})`;
    allPill.addEventListener('click', () => {
      workspaceMarksFilterColor = 'all';
      renderWorkspaceMarksList();
    });
    filterPillsEl.append(allPill);
    for (const [colorKey, colorHex] of Object.entries(highlightColors)) {
      let colorCount = 0;
      for (const d of allDocs) {
        colorCount += (d.highlights || []).filter(m => m.color === colorKey).length;
      }
      const pill = document.createElement('button');
      pill.type = 'button';
      pill.className = workspaceMarksFilterColor === colorKey ? 'highlight-filter-pill active' : 'highlight-filter-pill';
      pill.dataset.wsHighlightFilter = colorKey;
      pill.disabled = colorCount === 0;
      const dot = document.createElement('span');
      dot.className = 'highlight-filter-dot';
      dot.style.background = colorHex;
      const txt = document.createElement('span');
      txt.textContent = `${swatchNames[colorKey]} ${colorCount}`;
      pill.append(dot, txt);
      pill.addEventListener('click', () => {
        workspaceMarksFilterColor = workspaceMarksFilterColor === colorKey ? 'all' : colorKey;
        renderWorkspaceMarksList();
      });
      filterPillsEl.append(pill);
    }
  }
  listEl.replaceChildren();
  if (!filteredDocs.length) {
    const empty = document.createElement('div');
    empty.className = 'workspace-marks-empty';
    empty.textContent = (totalHighlights + totalBookmarks) === 0
      ? '当前工作区各打开文档暂无高亮标记、批注或页内书签。'
      : '未找到符合当前筛选条件的跨文档高亮、批注或书签。';
    listEl.append(empty);
    return;
  }
  for (const doc of filteredDocs) {
    const group = document.createElement('section');
    group.className = 'workspace-marks-doc-group';
    group.dataset.workspaceDocId = doc.id;
    const head = document.createElement('header');
    head.className = 'workspace-marks-doc-head';
    const docTitle = document.createElement('strong');
    docTitle.className = 'workspace-marks-doc-title';
    docTitle.textContent = doc.name;
    const docMeta = document.createElement('span');
    docMeta.className = 'workspace-marks-doc-meta';
    docMeta.textContent = `${doc.highlights.length} 处高亮 · ${doc.bookmarks.length} 处书签`;
    head.append(docTitle, docMeta);
    group.append(head);
    const itemsWrap = document.createElement('div');
    itemsWrap.className = 'workspace-marks-doc-items';
    for (const bm of doc.bookmarks) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'mark-item bookmark-item workspace-mark-jump-item';
      btn.dataset.wsJumpDoc = doc.id;
      btn.dataset.wsJumpFrom = String(bm.from);
      btn.dataset.wsJumpTo = String(bm.from);
      const badge = document.createElement('span');
      badge.className = 'bookmark-line-badge';
      badge.textContent = `书签 L${bm.line || 1}`;
      btn.append(badge);
      const parentH = findParentHeadingForOffset(doc.headings, bm.from);
      if (parentH?.text) {
        const chap = document.createElement('span');
        chap.className = 'bookmark-chapter-badge';
        chap.textContent = parentH.text.slice(0, 20);
        btn.append(chap);
      }
      const labelSpan = document.createElement('span');
      labelSpan.className = 'bookmark-label-text';
      labelSpan.textContent = bm.label || '阅读书签';
      btn.append(labelSpan);
      btn.addEventListener('click', async () => {
        find('#workspace-marks-dialog')?.close();
        if (doc.id !== recoveryDocumentId) {
          await switchDocument(doc.id);
        }
        reveal(bm.from, bm.from);
      });
      itemsWrap.append(btn);
    }
    for (const m of doc.highlights) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'mark-item workspace-mark-jump-item';
      btn.dataset.wsJumpDoc = doc.id;
      btn.dataset.wsJumpFrom = String(m.from);
      btn.dataset.wsJumpTo = String(m.to);
      btn.style.borderLeftColor = highlightColors[m.color] || highlightColors.yellow;
      const snippet = doc.source.slice(m.from, m.to).replace(/\s+/g, ' ').trim();
      const parentH = findParentHeadingForOffset(doc.headings, m.from);
      const topLine = document.createElement('span');
      topLine.className = 'mark-snippet-text';
      topLine.textContent = `${parentH?.text ? `[${parentH.text.slice(0, 18)}] ` : ''}${snippet.slice(0, 120) || '（空白选区）'}`;
      btn.append(topLine);
      if (typeof m.note === 'string' && m.note.trim()) {
        const noteSub = document.createElement('span');
        noteSub.className = 'mark-note-preview';
        noteSub.textContent = `批注：${m.note.trim()}`;
        btn.append(noteSub);
      }
      btn.addEventListener('click', async () => {
        find('#workspace-marks-dialog')?.close();
        if (doc.id !== recoveryDocumentId) {
          await switchDocument(doc.id);
        }
        reveal(m.from, m.to);
      });
      itemsWrap.append(btn);
    }
    group.append(itemsWrap);
    listEl.append(group);
  }
}

async function openWorkspaceMarksHub() {
  const dlg = find('#workspace-marks-dialog');
  if (!dlg) return;
  const searchInput = find('#workspace-marks-search');
  if (searchInput) searchInput.value = workspaceMarksSearchQuery;
  if (!dlg.open) dlg.showModal();
  await collectWorkspaceAnnotations();
  renderWorkspaceMarksList();
}

async function copyWorkspaceHighlightsAsMarkdown() {
  if (!cachedWorkspaceAnnotations.length) {
    await collectWorkspaceAnnotations();
  }
  const filteredDocs = getFilteredWorkspaceAnnotations(cachedWorkspaceAnnotations);
  const markdown = formatWorkspaceHighlightsAsMarkdown(filteredDocs, swatchNames);
  if (!markdown) {
    toast('当前工作区筛选范围暂无可导出的高亮与批注', true);
    return '';
  }
  window.__lastCopiedWorkspaceHighlightsMarkdown = markdown;
  try {
    await navigator.clipboard?.writeText?.(markdown);
  } catch {}
  toast(`已汇总复制 ${filteredDocs.length} 篇文档的高亮与批注读书笔记（Markdown）`);
  return markdown;
}

function runFormatDocumentTypography() {
  richEditor.flush();
  const result = formatMarkdownTypography(documentSession.source);
  if (!result.changed) {
    toast('当前文档排版已符合中英混排与空白规范');
    return;
  }
  const diff = minimalChange(documentSession.source, result.text);
  changeDocument(diff, 'command');
  toast(`已完成中英混排规范美化（优化 ${result.lineChanges} 行，可按 Ctrl+Z 撤销）`);
}

async function copyRenderedGraphicAsPng(kind, sourceValue) {
  try {
    const { renderGraphicPng } = await import('./export-document.js');
    const png = await renderGraphicPng(kind, sourceValue);
    window.__lastCopiedGraphicPng = { kind, width: png.width, height: png.height, dataLen: png.data?.length || 0 };
    const bytes = Uint8Array.from(atob(png.data), ch => ch.charCodeAt(0));
    const blob = new Blob([bytes], { type: 'image/png' });
    if (navigator.clipboard?.write && typeof ClipboardItem !== 'undefined') {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      toast(kind === 'mermaid' ? '已复制 2x 高清图表 PNG 到剪贴板' : '已复制高清公式图片到剪贴板');
    } else {
      const a = document.createElement('a');
      a.href = png.dataUrl;
      a.download = `${kind === 'mermaid' ? 'diagram' : 'formula'}-hd.png`;
      a.click();
      toast('已下载高清 PNG 图片');
    }
  } catch (error) {
    showError(error);
  }
}
async function reopenHistory(id) {
  if (openingHistory) return;
  openingHistory = true;
  try {
    if (!workspaceEnabled && !await confirmDiscard()) return;
    const data = await call('openHistory', { id });
    if (data?.missing) {
      find('#history-error-message').textContent = '原地址无该文件。';
      find('#history-error-path').textContent = data.path;
      find('#history-error-dialog').showModal();
    } else if (data) {
      find('#history-dialog').close();
      if (workspaceEnabled) await addOpenedDocuments(data); else await loadDocument(data);
    }
  } catch (error) {
    find('#history-error-message').textContent = error.message || '文件无法读取。';
    find('#history-error-path').textContent = '';
    find('#history-error-dialog').showModal();
  } finally { openingHistory = false; }
}
function openCodeDialog(kind, value, apply) {
  const titles = { mermaid: '编辑 Mermaid 图表', math_block: '编辑数学公式', math_inline: '编辑行内公式', code: '插入代码块', link: '插入链接' };
  find('#edit-title').textContent = titles[kind] || '编辑';
  find('#edit-content').innerHTML = '<label class="editor-label" for="block-input">' + (kind === 'link' ? '链接地址' : '源码') + '</label><textarea id="block-input" spellcheck="false" rows="10"></textarea>';
  find('#block-input').value = value;
  find('#block-input').readOnly = !apply;
  const submit = find('#edit-dialog [type="submit"]');
  if (submit) submit.hidden = !apply;
  if (kind === 'code') {
    const label = document.createElement('label'); label.className = 'select-setting'; label.textContent = '编程语言';
    const select = document.createElement('select'); select.id = 'block-language';
    for (const [key, name] of codeLanguages) select.add(new Option(name, key));
    label.append(select); find('#edit-content').prepend(label);
  }
  dialogApply = apply ? () => apply(find('#block-input').value, find('#block-language')?.value || 'plaintext') : null;
  find('#edit-dialog').showModal();
  find('#block-input').focus();
}

let diagramRotation = 0;

function resizeDiagramPreview() {
  if (!find('#diagram-dialog').open) return;
  const viewport = find('#diagram-viewport');
  const swapped = diagramRotation === 90 || diagramRotation === 270;
  const rawW = diagramSize?.width || Math.max(180, viewport.clientWidth - 40);
  const rawH = diagramSize?.height || 0;
  const effW = swapped && rawH > 0 ? rawH : rawW;
  const effH = swapped && rawH > 0 ? rawW : rawH;
  const stage = find('#diagram-stage');
  stage.style.width = Math.round(effW * diagramZoom) + 'px';
  stage.style.height = effH > 0 ? Math.round(effH * diagramZoom) + 'px' : '';
  stage.dataset.rotation = String(diagramRotation);
  const img = stage.querySelector('img');
  if (img) {
    img.dataset.rotation = String(diagramRotation);
    img.style.transform = diagramRotation ? `rotate(${diagramRotation}deg)` : '';
    img.style.transformOrigin = 'center center';
  }
  find('#diagram-zoom').textContent = Math.round(diagramZoom * 100) + '%';
  find('[data-action="diagram-zoom-out"]').disabled = diagramZoom <= .25;
  find('[data-action="diagram-zoom-in"]').disabled = diagramZoom >= 4;
}

let galleryImages = [];
let galleryIndex = -1;

const DIAGRAM_BACKDROP_MODES = ['theme', 'checker', 'dark', 'light'];
const DIAGRAM_BACKDROP_LABELS = {
  theme: '背景: 主题',
  checker: '背景: 棋盘',
  dark: '背景: 深黑',
  light: '背景: 纯白',
};
let diagramBackdropMode = 'theme';

function syncDiagramBackdropUi() {
  const vp = find('#diagram-viewport');
  if (vp) vp.dataset.backdrop = diagramBackdropMode;
  const btn = find('[data-action="diagram-backdrop"]');
  if (btn) btn.textContent = DIAGRAM_BACKDROP_LABELS[diagramBackdropMode] || '背景: 主题';
}

function cycleDiagramBackdrop() {
  if (!find('#diagram-dialog')?.open) return;
  const idx = DIAGRAM_BACKDROP_MODES.indexOf(diagramBackdropMode);
  diagramBackdropMode = DIAGRAM_BACKDROP_MODES[(idx + 1) % DIAGRAM_BACKDROP_MODES.length];
  syncDiagramBackdropUi();
}

function rotateDiagramImage90() {
  if (!find('#diagram-dialog')?.open || currentDiagramCode) return;
  diagramRotation = (diagramRotation + 90) % 360;
  if (diagramSize?.width > 0 && diagramSize?.height > 0) {
    const swapped = diagramRotation === 90 || diagramRotation === 270;
    const w = swapped ? diagramSize.height : diagramSize.width;
    const h = swapped ? diagramSize.width : diagramSize.height;
    updateDiagramGalleryControls(`${w} × ${h} px${diagramRotation ? ` · ${diagramRotation}°` : ''}`);
  }
  resizeDiagramPreview();
}

function collectDocumentGalleryImages() {
  const list = [];
  richEditor.parsed?.doc?.descendants(node => {
    if (node.type.name === 'image' && node.attrs?.src && !isImagePlaceholder(node.attrs.src)) {
      list.push({ src: node.attrs.src, alt: node.attrs.alt || '图片' });
    }
  });
  return list;
}

function updateDiagramGalleryControls(dimensionsText = '') {
  const prevBtn = find('[data-action="diagram-prev"]');
  const nextBtn = find('[data-action="diagram-next"]');
  const counterEl = find('#diagram-gallery-counter');
  const dimsEl = find('#diagram-dimensions');
  const hasGallery = galleryImages.length > 1 && galleryIndex >= 0;
  if (prevBtn) {
    prevBtn.hidden = !hasGallery;
    prevBtn.disabled = !hasGallery;
  }
  if (nextBtn) {
    nextBtn.hidden = !hasGallery;
    nextBtn.disabled = !hasGallery;
  }
  if (counterEl) {
    counterEl.hidden = !hasGallery;
    counterEl.textContent = hasGallery ? `${galleryIndex + 1} / ${galleryImages.length}` : '';
  }
  if (dimsEl) {
    dimsEl.hidden = !dimensionsText;
    dimsEl.textContent = dimensionsText;
  }
}

async function stepImageGallery(delta) {
  if (galleryImages.length <= 1 || galleryIndex < 0) return;
  const nextIdx = (galleryIndex + delta + galleryImages.length) % galleryImages.length;
  const target = galleryImages[nextIdx];
  if (target) await openImagePreview(target.src, target.alt, nextIdx);
}

async function exportCurrentDiagram(format) {
  if (!currentDiagramCode) return;
  try {
    const baseStem = (documentInfo.name || 'diagram').replace(/\.(md|markdown|txt)$/i, '').replace(/[\\/:*?"<>|]/g, '').trim() || 'diagram';
    const suggestedStem = `${baseStem}-图表`;
    if (format === 'svg') {
      const svgEl = find('#diagram-stage > svg');
      const rawSvg = svgEl ? new XMLSerializer().serializeToString(svgEl) : await renderMarkup('mermaid', currentDiagramCode, themes[settings.rightTheme]?.family === 'dark' ? 'dark' : 'neutral');
      const svgContent = rawSvg.startsWith('<?xml') ? rawSvg : `<?xml version="1.0" encoding="UTF-8"?>\n${rawSvg}`;
      window.__lastExportedDiagram = { format: 'svg', length: svgContent.length };
      const saved = await call('export', { format: 'svg', name: suggestedStem, svg: svgContent });
      if (saved) toast('已导出图表矢量 SVG 文件');
      return;
    }
    if (format === 'png') {
      const { renderGraphicPng } = await import('./export-document.js');
      const png = await renderGraphicPng('mermaid', currentDiagramCode);
      window.__lastExportedDiagram = { format: 'png', width: png.width, height: png.height, length: png.data?.length || 0 };
      const saved = await call('export', { format: 'png', name: suggestedStem, data: png.data });
      if (saved) toast('已导出 2x 高清图表 PNG 文件');
    }
  } catch (error) {
    showError(error);
  }
}

async function openDiagramPreview(code, edit) {
  const request = ++diagramRequest;
  currentDiagramCode = code || '';
  galleryImages = [];
  galleryIndex = -1;
  diagramRotation = 0;
  syncDiagramBackdropUi();
  updateDiagramGalleryControls('');
  if (find('[data-action="diagram-rotate"]')) find('[data-action="diagram-rotate"]').hidden = true;
  diagramZoom = .8; diagramEdit = edit; diagramSize = null;
  find('#diagram-title').textContent = '图表';
  find('[data-action="diagram-source"]').hidden = !edit;
  for (const sel of ['[data-action="diagram-copy-png"]', '[data-action="diagram-export-svg"]', '[data-action="diagram-export-png"]']) {
    if (find(sel)) find(sel).hidden = false;
  }
  find('#diagram-stage').textContent = '正在准备图表...';
  if (!find('#diagram-dialog').open) find('#diagram-dialog').showModal();
  resizeDiagramPreview();
  const markup = await renderMarkup('mermaid', code, themes[settings.rightTheme]?.family === 'dark' ? 'dark' : 'neutral');
  if (request !== diagramRequest || !find('#diagram-dialog').open) return;
  find('#diagram-stage').innerHTML = markup;
  const box = find('#diagram-stage > svg')?.viewBox.baseVal;
  if (box?.width > 0 && box.height > 0) diagramSize = { width: box.width, height: box.height };
  find('#diagram-viewport').scrollTop = 0; find('#diagram-viewport').scrollLeft = 0;
  resizeDiagramPreview();
}
async function openImageSource(path, alt) {
  if (!/\.svg(?:[?#]|$)|^data:image\/svg\+xml/i.test(path)) { await openImagePreview(path, alt); return; }
  const owner = recoveryDocumentId;
  const asset = await call('readAsset', { path });
  if (owner !== recoveryDocumentId) return;
  if (asset.mime !== 'image/svg+xml') { await openImagePreview(path, alt); return; }
  const text = new TextDecoder().decode(Uint8Array.from(atob(asset.data), character => character.charCodeAt(0)));
  const xml = new DOMParser().parseFromString(text, 'image/svg+xml');
  if (xml.querySelector('parsererror') || xml.documentElement.localName !== 'svg') throw new Error('SVG 源码格式不可用。');
  let source = xml.documentElement.getAttribute('content') || text;
  if (/^%3C/i.test(source)) { try { source = decodeURIComponent(source); } catch {} }
  if (find('#diagram-dialog').open) find('#diagram-dialog').close();
  openCodeDialog('svg', source, null);
  find('#edit-title').textContent = /^\s*<mxfile\b/.test(source) ? '查看 draw.io 源码（只读）' : '查看 SVG 源码（只读）';
}
async function openImagePreview(path, alt, explicitGalleryIndex = null) {
  const request = ++diagramRequest;
  currentDiagramCode = '';
  diagramRotation = 0;
  if (explicitGalleryIndex !== null && galleryImages[explicitGalleryIndex]) {
    galleryIndex = explicitGalleryIndex;
  } else {
    galleryImages = collectDocumentGalleryImages();
    galleryIndex = galleryImages.findIndex(item => item.src === path);
    if (galleryIndex < 0 && path) {
      galleryImages.push({ src: path, alt: alt || '图片' });
      galleryIndex = galleryImages.length - 1;
    }
  }
  updateDiagramGalleryControls('');
  syncDiagramBackdropUi();
  if (find('[data-action="diagram-rotate"]')) find('[data-action="diagram-rotate"]').hidden = false;
  diagramZoom = .8; diagramSize = null;
  const svg = /\.svg(?:[?#]|$)|^data:image\/svg\+xml/i.test(path);
  diagramEdit = svg ? () => openImageSource(path, alt).catch(showError) : null;
  find('[data-action="diagram-source"]').hidden = !diagramEdit;
  for (const sel of ['[data-action="diagram-copy-png"]', '[data-action="diagram-export-svg"]', '[data-action="diagram-export-png"]']) {
    if (find(sel)) find(sel).hidden = true;
  }
  find('#diagram-title').textContent = alt || '图片';
  find('#diagram-stage').textContent = '正在准备图片...';
  if (!find('#diagram-dialog').open) find('#diagram-dialog').showModal();
  const image = new Image(); image.alt = alt || '图片'; image.src = assetUrl(path);
  try { await image.decode(); }
  catch { if (request === diagramRequest) find('#diagram-stage').textContent = '图片无法显示，请检查文件路径和格式。'; return; }
  if (request !== diagramRequest || !find('#diagram-dialog').open) return;
  diagramSize = { width: image.naturalWidth, height: image.naturalHeight };
  updateDiagramGalleryControls(image.naturalWidth > 0 && image.naturalHeight > 0 ? `${image.naturalWidth} × ${image.naturalHeight} px` : '');
  find('#diagram-stage').replaceChildren(image);
  resizeDiagramPreview(); find('#diagram-viewport').scrollTop = 0; find('#diagram-viewport').scrollLeft = 0;
}
function insert(text, replace = true) {
  const from = selection.from;
  const to = replace ? selection.to : selection.from;
  changeDocument({ from, to, insert: text }, 'command');
  selection = { from: from + text.length, to: from + text.length };
  richEditor.flush();
  if (activePane === 'source') { sourceEditor.reveal(selection.from); sourceEditor.focus(); }
  else { richEditor.reveal(selection.from); richEditor.focus(); }
}
function format(action) {
  if (activePane === 'rich' && richEditor.format(action)) {
    updateSelectionToolsState();
    syncTableToolsState();
    return;
  }
  const selected = documentSession.source.slice(selection.from, selection.to);
  const wrappers = { bold: '**', italic: '*', strike: '~~', code: '`' };
  if (wrappers[action]) {
    const w = wrappers[action];
    const from = selection.from;
    const to = selection.to;
    const src = documentSession.source;
    if (selected.length > w.length * 2 && selected.startsWith(w) && selected.endsWith(w) && (action !== 'italic' || !selected.startsWith('**'))) {
      const inner = selected.slice(w.length, selected.length - w.length);
      changeDocument({ from, to, insert: inner }, 'command');
      selection = { from, to: from + inner.length };
      richEditor.flush();
      if (activePane === 'source') { sourceEditor.reveal(selection.from, selection.to); sourceEditor.focus(); }
      else { richEditor.reveal(selection.from, selection.to); richEditor.focus(); }
      setSelection(selection.from, selection.to);
      updateSelectionToolsState();
      return;
    }
    if (selected.length > 0 && from >= w.length && src.slice(from - w.length, from) === w && src.slice(to, to + w.length) === w && (action !== 'italic' || src.slice(from - 2, from) !== '**' || src.slice(from - 3, from) === '***')) {
      changeDocument({ from: from - w.length, to: to + w.length, insert: selected }, 'command');
      selection = { from: from - w.length, to: to - w.length };
      richEditor.flush();
      if (activePane === 'source') { sourceEditor.reveal(selection.from, selection.to); sourceEditor.focus(); }
      else { richEditor.reveal(selection.from, selection.to); richEditor.focus(); }
      setSelection(selection.from, selection.to);
      updateSelectionToolsState();
      return;
    }
    if (selected.length > 0) {
      const wrapped = w + selected + w;
      changeDocument({ from, to, insert: wrapped }, 'command');
      selection = { from: from + w.length, to: from + w.length + selected.length };
      richEditor.flush();
      if (activePane === 'source') { sourceEditor.reveal(selection.from, selection.to); sourceEditor.focus(); }
      else { richEditor.reveal(selection.from, selection.to); richEditor.focus(); }
      setSelection(selection.from, selection.to);
      updateSelectionToolsState();
      return;
    }
    insert(w + '文字' + w);
    return;
  }
  const headingPrefixes = { heading: '## ', 'heading-1': '# ', 'heading-2': '## ', 'heading-3': '### ', 'heading-4': '#### ' };
  if (headingPrefixes[action] || action === 'paragraph') {
    const start = documentSession.source.lastIndexOf('\n', selection.from - 1) + 1;
    const endIndex = documentSession.source.indexOf('\n', selection.to);
    const end = endIndex < 0 ? documentSession.source.length : endIndex;
    const prefix = headingPrefixes[action] || '';
    changeDocument({ from: start, to: end, insert: documentSession.source.slice(start, end).split('\n').map(line => prefix + line.replace(/^#{1,6}\s+/, '')).join('\n') }, 'command');
    return;
  }
  const prefixes = { bullet: '- ', ordered: '1. ', quote: '> ', 'task-list': '- [ ] ' };
  if (prefixes[action]) {
    const start = documentSession.source.lastIndexOf('\n', selection.from - 1) + 1;
    const endIndex = documentSession.source.indexOf('\n', selection.to);
    const end = endIndex < 0 ? documentSession.source.length : endIndex;
    changeDocument({ from: start, to: end, insert: documentSession.source.slice(start, end).split('\n').map(line => prefixes[action] + line).join('\n') }, 'command');
    richEditor.flush();
    return;
  }
  if (action.startsWith('callout-')) {
    const tag = action.slice('callout-'.length).toUpperCase();
    const src = documentSession.source;
    const start = src.lastIndexOf('\n', selection.from - 1) + 1;
    const endIndex = src.indexOf('\n', selection.to);
    const end = endIndex < 0 ? src.length : endIndex;
    const lineText = src.slice(start, end);
    const existingTagRe = /^(\s*>\s*\[!)(NOTE|TIP|IMPORTANT|WARNING|CAUTION)(\][+-]?[^\r\n]*)$/i;
    if (existingTagRe.test(lineText)) {
      const updated = lineText.replace(existingTagRe, `$1${tag}$3`);
      changeDocument({ from: start, to: end, insert: updated }, 'command');
      richEditor.flush();
      return;
    }
    if (/^\s*>\s*/.test(lineText) && selection.from === selection.to) {
      let blockStart = start;
      while (blockStart > 0) {
        const prevEnd = blockStart - 1;
        const prevStart = src.lastIndexOf('\n', prevEnd - 1) + 1;
        const prevLine = src.slice(prevStart, prevEnd);
        if (!/^\s*>/.test(prevLine)) break;
        blockStart = prevStart;
      }
      const firstLineEndIdx = src.indexOf('\n', blockStart);
      const firstLineEnd = firstLineEndIdx < 0 ? src.length : firstLineEndIdx;
      const firstLine = src.slice(blockStart, firstLineEnd);
      if (existingTagRe.test(firstLine)) {
        const updatedFirst = firstLine.replace(existingTagRe, `$1${tag}$3`);
        changeDocument({ from: blockStart, to: firstLineEnd, insert: updatedFirst }, 'command');
        richEditor.flush();
        return;
      }
    }
    const currentLines = lineText.trim();
    const body = currentLines ? currentLines.split('\n').map(line => '> ' + line.replace(/^>\s*/, '')).join('\n') : '> 请输入提示内容';
    const replacement = `> [!${tag}]\n${body}`;
    changeDocument({ from: start, to: end, insert: replacement }, 'command');
    richEditor.flush();
    return;
  }
  if (action.endsWith('-add') || action.endsWith('-delete')) toast('请先将光标放入表格。');
}
function formatByteSize(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

let pendingOrphanScan = null;

async function handleExtractEmbeddedImages() {
  if (incomingTransfer || detaching || draggingFile || workspaceBusy || closingWorkspace || imageImportBusy) return;
  imageImportBusy = true;
  try {
    richEditor.flush();
    const beforeSource = documentSession.source;
    const { extractEmbeddedImages } = await import('./embedded-images.js');
    const result = await extractEmbeddedImages(beforeSource, {
      folderMode: settings.imageFolderMode || 'inklet',
      importImage: payload => call('importImage', payload),
    });
    if (!result.extracted) {
      if (result.issues.length) {
        showError(new Error(`提取内嵌图片失败：${result.issues[0].message}`));
      } else {
        toast('当前文档没有可提取的内嵌 Base64 图片');
      }
      return;
    }
    const diff = minimalChange(beforeSource, result.source);
    if (diff.from !== diff.to || diff.insert.length > 0) {
      changeDocument(diff, 'command');
      richEditor.syncFromSource(documentSession.source);
    }
    toast(`已提取 ${result.extracted} 张内嵌图片至本地归档目录`);
  } catch (error) {
    showError(error);
  } finally {
    imageImportBusy = false;
  }
}

async function handleScanOrphanAssets() {
  try {
    richEditor.flush();
    if (!documentInfo.path) {
      toast('请先保存当前 Markdown 文档，再扫描本地归档目录');
      return;
    }
    const activeReferences = [];
    richEditor.parsed.doc.descendants(node => {
      if (node.type.name === 'image' && node.attrs.src && !node.attrs.src.startsWith('data:') && !isImagePlaceholder(node.attrs.src)) {
        activeReferences.push(node.attrs.src);
      }
    });
    const openSiblingSources = {};
    for (const entry of workspaceEntries()) {
      if (entry.id === recoveryDocumentId) continue;
      const entryPath = entry.info?.path;
      if (entryPath && entry.state?.session?.source !== undefined) {
        openSiblingSources[entryPath] = entry.state.session.source;
      }
    }
    const scan = await call('scanOrphanAssets', {
      folderMode: settings.imageFolderMode || 'inklet',
      references: activeReferences,
      openSiblingSources,
    });
    pendingOrphanScan = {
      folderMode: settings.imageFolderMode || 'inklet',
      folder: scan.folder,
      orphans: Array.isArray(scan.orphans) ? scan.orphans : [],
      orphanBytes: Number(scan.orphanBytes) || 0,
      totalFiles: Number(scan.totalFiles) || 0,
      referencedCount: Number(scan.referencedCount) || 0,
    };
    const dialog = find('#asset-cleanup-dialog');
    const summaryEl = find('#asset-cleanup-summary');
    const listEl = find('#asset-cleanup-list');
    const confirmBtn = find('#asset-cleanup-confirm');
    if (!dialog || !summaryEl || !listEl || !confirmBtn) return;

    listEl.innerHTML = '';
    if (pendingOrphanScan.orphans.length === 0) {
      summaryEl.textContent = `归档目录「${pendingOrphanScan.folder}」共检测到 ${pendingOrphanScan.totalFiles} 张图片，全部处于被引用状态，无需清理。`;
      confirmBtn.hidden = true;
    } else {
      summaryEl.textContent = `归档目录「${pendingOrphanScan.folder}」共 ${pendingOrphanScan.totalFiles} 张图片，发现 ${pendingOrphanScan.orphans.length} 张未被当前及同目录文档引用的孤立图片（合计 ${formatByteSize(pendingOrphanScan.orphanBytes)}）：`;
      confirmBtn.hidden = false;
      confirmBtn.disabled = false;
      for (const item of pendingOrphanScan.orphans) {
        const row = document.createElement('label');
        row.className = 'asset-cleanup-item';
        row.setAttribute('role', 'listitem');
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = true;
        cb.dataset.orphanPath = item.path;
        const pathSpan = document.createElement('span');
        pathSpan.className = 'asset-cleanup-path';
        pathSpan.textContent = item.path;
        const sizeSpan = document.createElement('span');
        sizeSpan.className = 'asset-cleanup-size';
        sizeSpan.textContent = formatByteSize(item.size);
        row.append(cb, pathSpan, sizeSpan);
        listEl.append(row);
      }
    }
    if (!dialog.open) dialog.showModal();
  } catch (error) {
    showError(error);
  }
}

async function handleConfirmDeleteOrphans() {
  const dialog = find('#asset-cleanup-dialog');
  if (!pendingOrphanScan || !dialog) return;
  const selectedPaths = [...dialog.querySelectorAll('input[data-orphan-path]:checked')].map(el => el.dataset.orphanPath).filter(Boolean);
  if (!selectedPaths.length) {
    toast('未勾选需要清理的图片');
    return;
  }
  const confirmBtn = find('#asset-cleanup-confirm');
  if (confirmBtn) confirmBtn.disabled = true;
  try {
    const res = await call('deleteOrphanAssets', {
      folderMode: pendingOrphanScan.folderMode,
      paths: selectedPaths,
    });
    pendingOrphanScan = null;
    dialog.close();
    toast(`已清理 ${res.deletedCount} 张未引用图片（释放 ${formatByteSize(res.freedBytes)}）`);
  } catch (error) {
    if (confirmBtn) confirmBtn.disabled = false;
    showError(error);
  }
}

function reloadDocumentImages() {
  find('#image-access').hidden = true;
  for (const image of find('#rich-editor').querySelectorAll('img[data-image-source]')) {
    const url = assetUrl(image.dataset.imageSource);
    image.src = url && !url.startsWith('data:') ? url + (url.includes('?') ? '&' : '?') + 'reload=' + Date.now() : url;
  }
}
let pendingImageInsertTarget = null;
function captureCurrentImageInsertTarget(explicitRichPos = null) {
  if (activePane === 'rich' && settings.rich && richEditor.view) {
    const pmState = richEditor.view.state;
    const prosePos = Number.isInteger(explicitRichPos) ? explicitRichPos : pmState.selection.from;
    return {
      pane: 'rich',
      prosePos,
      sourceFrom: selection.from,
      sourceTo: selection.to,
    };
  }
  return {
    pane: 'source',
    sourceFrom: selection.from,
    sourceTo: selection.to,
  };
}
async function importImages(files, explicitTarget = null) {
  if (incomingTransfer || detaching || draggingFile || workspaceBusy || closingWorkspace || imageImportBusy) return;
  const insertTarget = explicitTarget || pendingImageInsertTarget || captureCurrentImageInsertTarget();
  pendingImageInsertTarget = null;
  imageImportBusy = true;
  try {
  let runningRichPos = insertTarget.pane === 'rich' ? insertTarget.prosePos : null;
  let runningSourceFrom = insertTarget.sourceFrom;
  let runningSourceTo = insertTarget.sourceTo;
  for (const file of files) {
    if (!/^image\/(png|jpeg|webp|gif|bmp)$/.test(file.type)) { toast('支持 PNG、JPEG、WebP、GIF 和 BMP 图片。', true); continue; }
    if (file.size > 25 * 1024 * 1024) { toast('单张图片不能超过 25 MB。', true); continue; }
    let blob = file;
    if (settings.compress && file.type !== 'image/gif') {
      const bitmap = await createImageBitmap(file);
      if (Math.max(bitmap.width, bitmap.height) > 1920) {
        const scale = 1920 / Math.max(bitmap.width, bitmap.height);
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(bitmap.width * scale); canvas.height = Math.round(bitmap.height * scale);
        canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        blob = await new Promise(resolve => canvas.toBlob(resolve, file.type === 'image/png' ? 'image/png' : 'image/jpeg', 0.88));
      }
      bitmap.close();
    }
    const dataUrl = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(blob); });
    const result = await call('importImage', { name: file.name || '图片', mime: blob.type, data: dataUrl.split(',')[1], folderMode: settings.imageFolderMode || 'inklet' });
    if (result) {
      if (insertTarget.pane === 'rich' && settings.rich && richEditor.view) {
        const richRes = richEditor.insertImageAt({ src: result.path, alt: file.name || '图片' }, runningRichPos);
        if (richRes) {
          runningRichPos = richRes.nextProsePos;
          selection = { from: richRes.sourceCursor, to: richRes.sourceCursor };
          continue;
        }
      }
      const inserted = imageInsertion(documentSession.source, runningSourceFrom, runningSourceTo, { src: result.path, alt: file.name || '图片' });
      if (inserted.change) changeDocument(inserted.change, 'command');
      richEditor.flush();
      selection = { from: inserted.cursor, to: inserted.cursor };
      runningSourceFrom = inserted.cursor;
      runningSourceTo = inserted.cursor;
      if (activePane === 'source') { sourceEditor.reveal(inserted.cursor); sourceEditor.focus(); }
      else { richEditor.reveal(inserted.cursor); richEditor.focus(); }
    }
  }
  } finally { imageImportBusy = false; resumeDocumentSwitch(); }
}
let plainTextPasteUntil = 0;
async function pastePlainTextNow() {
  try {
    const raw = await navigator.clipboard?.readText?.();
    if (typeof raw === 'string' && raw.length > 0) {
      insert(raw.replace(/\r\n/g, '\n'), true);
      toast('已按纯文本粘贴');
      return true;
    }
  } catch {}
  return false;
}
function pasteImages(event) {
  const files = [...(event.clipboardData?.files || [])].filter(file => file.type.startsWith('image/'));
  if (files.length) {
    event.preventDefault();
    importImages(files, captureCurrentImageInsertTarget()).catch(showError);
    return true;
  }
  const clipboard = event.clipboardData;
  if (!clipboard) return false;
  const forcePlain = performance.now() < plainTextPasteUntil;
  plainTextPasteUntil = 0;
  const plain = clipboard.getData('text/plain') || '';
  if (forcePlain) {
    if (!plain) return false;
    event.preventDefault();
    insert(plain.replace(/\r\n/g, '\n'), true);
    toast('已按纯文本粘贴');
    return true;
  }
  const from = Math.min(selection.from, selection.to);
  const to = Math.max(selection.from, selection.to);
  if (isPositionInsideCodeFenceFast(documentSession.source, from)) return false;
  if (activePane === 'rich') {
    const $from = richEditor.view?.state?.selection?.$from;
    if ($from?.parent?.type?.name === 'code_block') return false;
    if (plain.includes('\t') && richEditor.findActiveTableContext()) {
      event.preventDefault();
      loadSmartPaste().then(mod => {
        const filled = richEditor.pasteTsvGridIntoActiveTable(plain, mod.parseTsvGrid);
        if (filled) {
          syncTableToolsState();
          toast(filled.expanded
            ? `已填充 ${filled.rows}×${filled.cols} 单元格并自动扩充表格`
            : `已将 ${filled.rows}×${filled.cols} 单元格填充至当前表格`);
        } else {
          insert(plain.replace(/\r\n/g, '\n'), true);
        }
      }).catch(() => {
        insert(plain.replace(/\r\n/g, '\n'), true);
      });
      return true;
    }
  }
  if (activePane === 'rich' && richEditor.hasTextSelection) {
    const richApplied = richEditor.pasteSmartUrlOnSelection(plain);
    if (richApplied) {
      event.preventDefault();
      updateSelectionToolsState();
      toast(richApplied.updatedExisting ? '已更新选中文字的超链接地址（可 Ctrl+Z 撤销）' : '已将选中文字包装为超链接（可 Ctrl+Z 撤销）');
      return true;
    }
  }
  if (to > from) {
    const selectedRaw = documentSession.source.slice(from, to);
    const smartUrl = applySmartUrlToMarkdownSelection(selectedRaw, plain);
    if (smartUrl) {
      event.preventDefault();
      changeDocument({ from, to, insert: smartUrl.markdown }, 'command');
      toast(smartUrl.updatedExisting ? '已更新选中文字的超链接地址（可 Ctrl+Z 撤销）' : '已将选中文字包装为超链接（可 Ctrl+Z 撤销）');
      return true;
    }
  }
  const rawHtml = clipboard.getData('text/html') || '';
  const hasRichCandidate = (rawHtml && /<(?:h[1-6]|strong|b|em|i|del|s|strike|mark|sup|sub|code|pre|blockquote|ul|ol|li|table|thead|tbody|tr|th|td|a|img|hr)\b/i.test(rawHtml)
    && (!/<div\b/i.test(rawHtml) || /<(?:h[1-6]|strong|b|em|i|del|s|strike|mark|sup|sub|blockquote|ul|ol|li|table|a|img|hr|pre)\b/i.test(rawHtml)))
    || (plain.includes('\t') && plain.includes('\n'));
  if (!hasRichCandidate) return false;
  const sanitizedHtml = rawHtml
    ? DOMPurify.sanitize(rawHtml, {
        FORBID_TAGS: ['script', 'style', 'iframe', 'object', 'embed', 'svg', 'canvas', 'meta', 'link', 'template'],
        FORBID_ATTR: ['onerror', 'onload', 'onclick', 'onmouseover'],
      })
    : '';
  event.preventDefault();
  loadSmartPaste().then(({ smartPasteMarkdown }) => {
    const smart = smartPasteMarkdown({ html: sanitizedHtml, plain });
    if (!smart.converted || !smart.markdown) {
      if (plain) insert(plain.replace(/\r\n/g, '\n'), true);
      return;
    }
    const curFrom = Math.min(selection.from, selection.to);
    const curTo = Math.max(selection.from, selection.to);
    const isBlockPaste = smart.kind === 'table' || smart.kind === 'tsv' || smart.markdown.includes('\n');
    let toInsert = smart.markdown;
    if (isBlockPaste) {
      const beforeChar = curFrom > 0 ? documentSession.source[curFrom - 1] : '\n';
      const afterChar = curTo < documentSession.source.length ? documentSession.source[curTo] : '\n';
      const prefix = beforeChar === '\n' ? '' : '\n\n';
      const suffix = afterChar === '\n' ? '' : '\n\n';
      toInsert = prefix + toInsert + suffix;
    }
    insert(toInsert, true);
    toast(smart.kind === 'tsv' || smart.kind === 'table' ? '已智能转换为 Markdown 表格' : '已智能粘贴为 Markdown 格式');
  }).catch(showError);
  return true;
}
function dropFiles(event) {
  const files = [...(event.dataTransfer?.files || [])];
  if (!files.length) return false;
  event.preventDefault();
  const images = files.filter(file => file.type.startsWith('image/'));
  if (images.length) {
    let dropTarget = null;
    if (activePane === 'rich' && settings.rich && richEditor.view && Number.isFinite(event.clientX) && Number.isFinite(event.clientY)) {
      const coordPos = richEditor.posAtClientCoords(event.clientX, event.clientY);
      dropTarget = captureCurrentImageInsertTarget(coordPos);
    } else {
      dropTarget = captureCurrentImageInsertTarget();
    }
    importImages(images, dropTarget).catch(showError);
  }
  else if (/\.(md|markdown|txt)$/i.test(files[0].name)) (async () => {
    for (const file of files.filter(file => /\.(md|markdown|txt)$/i.test(file.name))) {
      if (file.size > 24 * 1024 * 1024) throw new Error('当前版本支持不超过 24 MB 的 Markdown 文件。');
      if (!workspaceEnabled && !await confirmDiscard()) return;
      const draft = await call('new');
      const data = { ...draft, text: (await file.text()).replace(/\r\n/g, '\n'), name: file.name };
      if (workspaceEnabled) await addOpenedDocuments(data, true); else await loadDocument(data, true);
    }
  })().catch(showError);
  return true;
}
function toggleSearch(show = find('#search-panel').hidden) {
  find('#search-panel').hidden = !show;
  if (show) {
    find('#selection-tools').hidden = true;
    find('#search-input').focus({ preventScroll: true });
    find('#search-input').select();
    searchCursor = null; pendingSearchStep = 0;
    if (find('#search-input').value || results.length || paintedResults.length) scheduleSearch(false);
    else reportSearchState();
  } else {
    clearTimeout(searchTimer); searchTimer = null; searchId++; searching = false;
    searchCursor = null; pendingSearchStep = 0;
    if (searchPaintFrame !== null) { cancelAnimationFrame(searchPaintFrame); searchPaintFrame = null; }
    invalidateSearch(true, false);
    sourceEditor.refreshSearch();
    richEditor.refreshSearch();
    reportSearchState();
  }
  if (!find('#table-tools').hidden) {
    syncTableToolsState();
    requestAnimationFrame(syncTableToolsState);
  }
}

function renderSearchResults() {
  const panel = find('#search-results-panel');
  panel.hidden = settings.searchResults !== true || find('#search-panel').hidden || !settings.rich;
  const list = find('#search-results-list');
  list.replaceChildren(); searchGroups = [];
  if (panel.hidden) return;
  if (results.length && resultsRevision === documentSession.revision) {
    richEditor.flush();
    searchGroups = groupSearchMatches(results, outlineOf(richEditor.parsed));
  }
  find('#search-results-summary').textContent = searching ? '查找中...' : searchFailed ? '查找暂不可用' : totalResults > results.length ? `前 ${results.length.toLocaleString()} / 共 ${totalResults.toLocaleString()} 处` : `${totalResults.toLocaleString()} 处 · ${searchGroups.length} 个位置`;
  if (!searchGroups.length) {
    const empty = document.createElement('p'); empty.className = 'search-results-empty';
    empty.textContent = searching ? '查找中...' : searchFailed ? '查找暂不可用' : '暂无匹配'; list.append(empty); return;
  }
  const revision = resultsRevision;
  const request = searchId;
  for (const [index, group] of searchGroups.entries()) {
    const row = document.createElement('button'); row.type = 'button'; row.className = 'search-result-heading';
    row.dataset.groupIndex = index; row.title = group.title;
    const title = document.createElement('span'); title.className = 'search-result-title'; title.textContent = group.title;
    const count = document.createElement('span'); count.className = 'search-result-count'; count.textContent = group.count.toLocaleString();
    row.append(title, count);
    row.addEventListener('click', () => { if (request === searchId && revision === documentSession.revision) selectMatch(group.firstMatch); });
    list.append(row);
  }
  highlightSearchGroup();
}

function highlightSearchGroup() {
  const active = searchGroups.findIndex(group => selectedResult >= group.firstMatch && selectedResult <= group.lastMatch);
  for (const row of find('#search-results-list').querySelectorAll('[data-group-index]')) {
    const current = Number(row.dataset.groupIndex) === active;
    row.classList.toggle('active', current);
    if (current) row.setAttribute('aria-current', 'true'); else row.removeAttribute('aria-current');
  }
  find('#search-results-list [aria-current="true"]')?.scrollIntoView({ block: 'nearest' });
}
function reportSearchState(failed = false) {
  if (desktop) call('searchState', { active: !find('#search-panel').hidden, queryLength: find('#search-input').value.length, matches: totalResults, failed }).catch(() => {});
}
let searchPaintFrame = null;
function refreshSearchPresentation() {
  if (searchPaintFrame !== null) return;
  searchPaintFrame = requestAnimationFrame(() => {
    searchPaintFrame = null;
    sourceEditor.refreshSearch();
    richEditor.refreshSearch();
  });
}
function invalidateSearch(clearPainted = true, preserveSelection = false) {
  const keep = preserveSelection === true;
  if (!keep) {
    searchCursor = null;
    pendingSearchStep = 0;
  } else if (!searchCursor && selectedResult >= 0 && results[selectedResult]) {
    searchCursor = captureSearchCursor(documentSession.source, results, totalResults, selectedResult);
  }
  const painted = clearPainted && paintedResults.length > 0;
  if (clearPainted) paintedResults = [];
  results = []; totalResults = 0; selectedResult = -1; resultsRevision = -1;
  if (!keep || !searchCursor) {
    find('#search-count').textContent = '0 处';
    find('#search-time').textContent = '';
    for (const action of ['previous', 'next', 'replace', 'replace-all']) find(`#search-panel [data-action="${action}"]`).disabled = true;
  }
  if (painted) refreshSearchPresentation();
  renderSearchResults();
}
let activeSearchScope = 'all';
function syncSearchScopeButton() {
  const btn = find('#search-scope-toggle');
  if (!btn) return;
  btn.dataset.searchScope = activeSearchScope;
  btn.textContent = SEARCH_SCOPE_LABELS[activeSearchScope] || '全文';
  btn.setAttribute('aria-pressed', String(activeSearchScope !== 'all'));
}
function setSearchScope(scope) {
  const next = SEARCH_SCOPES.includes(scope) ? scope : 'all';
  activeSearchScope = next;
  syncSearchScopeButton();
  scheduleSearch();
}
function currentSearchOptions() {
  return {
    sensitive: find('#case-toggle')?.getAttribute('aria-pressed') === 'true',
    whole: find('#whole-toggle')?.getAttribute('aria-pressed') === 'true',
    regex: find('#regex-toggle')?.getAttribute('aria-pressed') === 'true',
    scope: activeSearchScope,
  };
}
function setSearchRegexInvalid(errorMessage) {
  const input = find('#search-input');
  const countEl = find('#search-count');
  if (errorMessage) {
    input?.classList.add('search-input-invalid');
    input?.setAttribute('aria-invalid', 'true');
    if (input) input.title = '正则表达式语法错误：' + errorMessage;
    if (countEl) {
      countEl.textContent = '正则无效';
      countEl.classList.add('search-count-error');
    }
  } else {
    input?.classList.remove('search-input-invalid');
    input?.removeAttribute('aria-invalid');
    if (input) input.title = '';
    countEl?.classList.remove('search-count-error');
  }
}
function runSearchWorkerNow() {
  if (searchTimer) { clearTimeout(searchTimer); searchTimer = null; }
  reportSearchState();
  ensureSearchWorker().postMessage({ type: 'search', id: searchId, revision: documentSession.revision, query: find('#search-input').value, options: currentSearchOptions() });
}
function scheduleSearch(preserveSelection = false) {
  const keep = preserveSelection === true;
  clearTimeout(searchTimer); searchTimer = null; searchId++;
  setSearchRegexInvalid(null);
  searching = !find('#search-panel').hidden && !!find('#search-input').value;
  invalidateSearch(!searching, keep);
  if (!searching) { reportSearchState(); return; }
  if (!keep || !searchCursor) find('#search-count').textContent = '查找中...';
  searchTimer = setTimeout(() => {
    searchTimer = null;
    runSearchWorkerNow();
  }, 80);
}
function receiveSearchResults(event) {
  if (find('#search-panel').hidden || event.data.id !== searchId || event.data.revision !== documentSession.revision) return;
  if (event.data.error) {
    results = [];
    paintedResults = [];
    totalResults = 0;
    selectedResult = -1;
    resultsRevision = documentSession.revision;
    searching = false;
    setSearchRegexInvalid(event.data.error);
    find('#search-time').textContent = '';
    for (const action of ['previous', 'next', 'replace', 'replace-all']) find(`#search-panel [data-action="${action}"]`).disabled = true;
    refreshSearchPresentation();
    renderSearchResults();
    reportSearchState();
    return;
  }
  setSearchRegexInvalid(null);
  results = event.data.matches.slice(0, 5000).filter(match => Number.isInteger(match.from) && Number.isInteger(match.to) && match.from >= 0 && match.to > match.from && match.to <= documentSession.source.length);
  paintedResults = results;
  totalResults = event.data.count;
  resultsRevision = documentSession.revision;
  searching = false;
  searchCursor = resolveSearchCursor(documentSession.source, results, totalResults, searchCursor);
  if (searchCursor) {
    selectedResult = searchCursor.consumed ? searchCursor.index - 1 : searchCursor.index;
    const displayNum = searchCursor.consumed ? Math.max(1, searchCursor.index) : selectedResult + 1;
    find('#search-count').textContent = displayNum + ' / ' + totalResults.toLocaleString();
  } else {
    selectedResult = -1;
    find('#search-count').textContent = totalResults.toLocaleString() + ' 处' + (totalResults > results.length ? ' · 前 ' + results.length : '');
  }
  find('#search-time').textContent = Math.round(event.data.duration) + ' ms';
  for (const action of ['previous', 'next', 'replace', 'replace-all']) find(`#search-panel [data-action="${action}"]`).disabled = !results.length || (action === 'replace-all' && totalResults > results.length);
  refreshSearchPresentation();
  renderSearchResults();
  reportSearchState();
  if (pendingSearchStep !== 0 && results.length) {
    const step = pendingSearchStep;
    pendingSearchStep = 0;
    nextMatch(step);
  }
}
function handleSearchFailure(event) {
  event.preventDefault();
  clearTimeout(searchTimer); searchTimer = null;
  searchFailed = true;
  searching = false;
  searchWorker?.terminate();
  searchId++;
  invalidateSearch();
  find('#search-count').textContent = '查找暂不可用';
  reportSearchState(true);
  toast('查找进程异常，请重新输入查找内容重试。', true);
}
function nextMatch(direction) {
  richEditor.flush();
  if (searching || (resultsRevision !== documentSession.revision && !find('#search-panel').hidden && find('#search-input').value)) {
    pendingSearchStep = direction;
    if (searchTimer) runSearchWorkerNow();
    return;
  }
  if (!results.length || resultsRevision !== documentSession.revision) return;
  const nextIndex = stepSearchCursor(searchCursor, results.length, direction);
  if (nextIndex >= 0) selectMatch(nextIndex);
}
function selectMatch(index) {
  if (!results[index] || resultsRevision !== documentSession.revision) return;
  selectedResult = index;
  searchCursor = captureSearchCursor(documentSession.source, results, totalResults, index);
  refreshSearchPresentation();
  const match = results[selectedResult];
  reveal(match.from, match.to);
  find('#search-count').textContent = (selectedResult + 1) + ' / ' + totalResults.toLocaleString();
  highlightSearchGroup();
}
function replaceCurrent() {
  if (!results.length || resultsRevision !== documentSession.revision) return;
  if (selectedResult < 0 || searchCursor?.consumed) nextMatch(1);
  const match = results[selectedResult];
  if (!match) return;
  const query = find('#search-input').value;
  const opts = currentSearchOptions();
  const insertText = formatReplacement(documentSession.source, match, find('#replace-input').value, query, opts);
  changeDocument({ ...match, insert: insertText }, 'command');
}
async function replaceAll() {
  if (!results.length || resultsRevision !== documentSession.revision) return;
  if (totalResults > results.length) { toast('匹配数量超过 5000，请缩小查找范围后替换。', true); return; }
  const replacement = find('#replace-input').value;
  const query = find('#search-input').value;
  const opts = currentSearchOptions();
  const count = results.length;
  const previous = documentSession.source;
  if (documentSession.replaceBatch(results.map(match => ({
    ...match,
    insert: formatReplacement(previous, match, replacement, query, opts),
  })))) {
    sourceEditor.replace(minimalChange(previous, documentSession.source));
    richEditor.syncFromSource(documentSession.source);
    searchWorker?.postMessage({ type: 'document', source: documentSession.source, revision: documentSession.revision });
    changed();
  }
  results = []; paintedResults = []; scheduleSearch(); toast('已替换 ' + count + ' 处，可撤销。');
}
function tableDialog() {
  find('#edit-title').textContent = '插入表格';
  find('#edit-content').innerHTML = '<div class="table-size"><label>行数<input type="number" id="table-rows" min="2" max="100" value="3" required></label><label>列数<input type="number" id="table-columns" min="1" max="20" value="3" required></label></div>';
  dialogApply = () => {
    const rows = Math.min(100, Math.max(2, Number(find('#table-rows').value)));
    const columns = Math.min(20, Math.max(1, Number(find('#table-columns').value)));
    const header = '| ' + Array.from({ length: columns }, (_, index) => '列 ' + (index + 1)).join(' | ') + ' |';
    const separator = '| ' + Array(columns).fill('---').join(' | ') + ' |';
    const row = '| ' + Array(columns).fill(' ').join(' | ') + ' |';
    insert('\n\n' + [header, separator, ...Array(rows - 1).fill(row)].join('\n') + '\n\n');
  };
  find('#edit-dialog').showModal();
}
let updateManifest = null;
let checkingUpdate = false;
let updatingSelf = false;
let autoPromptedVersionInSession = '';
const defaultReleasePageUrl = 'https://qingyumin.github.io/inklet/';
function syncUpdateIndicators() {
  const pill = find('#update-pill-button');
  const pillText = find('#update-pill-text');
  const checkBtn = find('#check-update-button');
  const statusEl = find('#about-update-status');
  if (updateManifest?.latestVersion) {
    if (pill) {
      pill.hidden = false;
      if (pillText) pillText.textContent = `新版 v${updateManifest.latestVersion}`;
    }
    if (checkBtn) {
      checkBtn.disabled = false;
      checkBtn.textContent = `升级 v${updateManifest.latestVersion}`;
      checkBtn.dataset.hasUpdate = 'true';
    }
    if (statusEl) {
      statusEl.hidden = true;
    }
  } else {
    if (pill) pill.hidden = true;
    if (checkBtn && !checkingUpdate) {
      checkBtn.disabled = false;
      checkBtn.textContent = '检查新版';
      delete checkBtn.dataset.hasUpdate;
    }
  }
}
function openUpdateModal(manifest = updateManifest) {
  if (!manifest || !manifest.latestVersion) return;
  updateManifest = manifest;
  syncUpdateIndicators();
  const aboutDialog = find('#about-dialog');
  if (aboutDialog?.open) aboutDialog.close();
  const dialog = find('#update-dialog');
  if (!dialog) return;
  find('#update-version-badge').textContent = `v${manifest.latestVersion}`;
  const sizeMb = manifest.sizeBytes > 0 ? `${(manifest.sizeBytes / 1048576).toFixed(1)} MB 便携包` : '便携包免安装';
  find('#update-meta-line').textContent = `当前版本 v${manifest.currentVersion || releaseNotes[0][0]} → 最新版本 v${manifest.latestVersion} · ${sizeMb}（保留工作空间与手稿）`;
  const publishedEl = find('#update-published-at');
  if (publishedEl) {
    publishedEl.textContent = manifest.publishedAt || '';
    if (manifest.publishedAt) publishedEl.setAttribute('datetime', manifest.publishedAt);
  }
  const listEl = find('#update-notes-list');
  listEl.replaceChildren();
  const notes = Array.isArray(manifest.notes) && manifest.notes.length
    ? manifest.notes
    : [manifest.summary || '常规性能优化与桌面读写稳定性升级'];
  for (const note of notes.slice(0, 5)) {
    const li = document.createElement('li');
    li.textContent = note;
    listEl.append(li);
  }
  if (!updatingSelf) {
    const banner = find('#update-security-banner');
    banner.dataset.state = 'ready';
    find('#update-security-text').textContent = '✓ RSA-2048 官方签名与 SHA-256 完整性核验 · 自动备份回滚保护';
    find('#update-progress-percent').hidden = true;
    find('#update-progress-track').hidden = true;
    find('#update-progress-fill').style.width = '0%';
    find('#update-later-button').disabled = false;
    find('#update-close-icon').disabled = false;
    find('#update-now-button').disabled = false;
    find('#update-now-button').textContent = '立即一键升级';
  }
  if (!dialog.open) dialog.showModal();
}
async function handleCheckUpdate(manual = true) {
  if (checkingUpdate || updatingSelf) return;
  if (manual && updateManifest?.latestVersion) {
    openUpdateModal(updateManifest);
    return;
  }
  checkingUpdate = true;
  const checkBtn = find('#check-update-button');
  const statusEl = find('#about-update-status');
  if (manual && checkBtn) {
    checkBtn.disabled = true;
    checkBtn.textContent = '查询中...';
  }
  if (statusEl) statusEl.hidden = true;
  try {
    const result = await call('checkUpdate', { manual });
    checkingUpdate = false;
    if (result?.hasUpdate && result.manifest?.latestVersion) {
      updateManifest = result.manifest;
      syncUpdateIndicators();
      const shouldOpen = manual || (settings.autoCheckUpdate !== false && autoPromptedVersionInSession !== result.manifest.latestVersion);
      if (shouldOpen) {
        autoPromptedVersionInSession = result.manifest.latestVersion;
        openUpdateModal(result.manifest);
      }
    } else {
      syncUpdateIndicators();
      if (manual) {
        if (checkBtn) checkBtn.textContent = '已是最新 ✓';
        toast(`当前运行的 Inklet 墨点 v${releaseNotes[0][0]} 已是最新发布版本。`);
      }
    }
  } catch (error) {
    checkingUpdate = false;
    syncUpdateIndicators();
    if (manual) toast('检查在线更新失败，请稍后重试或访问官方发布页。', true);
  }
}
async function handleApplyUpdate() {
  if (updatingSelf || !updateManifest) return;
  updatingSelf = true;
  const banner = find('#update-security-banner');
  const secText = find('#update-security-text');
  const pctEl = find('#update-progress-percent');
  const trackEl = find('#update-progress-track');
  const fillEl = find('#update-progress-fill');
  const laterBtn = find('#update-later-button');
  const closeIcon = find('#update-close-icon');
  const nowBtn = find('#update-now-button');
  banner.dataset.state = 'updating';
  secText.textContent = '正在准备安全工作区快照并连接更新节点...';
  pctEl.hidden = false;
  pctEl.textContent = '8%';
  trackEl.hidden = false;
  fillEl.style.width = '8%';
  laterBtn.disabled = true;
  closeIcon.disabled = true;
  nowBtn.disabled = true;
  nowBtn.textContent = '正在安全升级...';
  try {
    await readingTracker?.flush().catch(() => {});
    await recoveryWriter?.flush().catch(() => {});
    const result = await call('applyUpdate', { skipRelaunch: Boolean(window.__INKLET_SKIP_UPDATE_RELAUNCH__), latestVersion: updateManifest.latestVersion });
    if (!result?.ok) {
      updatingSelf = false;
      banner.dataset.state = 'error';
      secText.textContent = '⚠ ' + (result?.error || '在线自动升级未完成，请点击左下方前往官方发布页下载新版。');
      pctEl.hidden = true;
      trackEl.hidden = true;
      laterBtn.disabled = false;
      closeIcon.disabled = false;
      nowBtn.disabled = false;
      nowBtn.textContent = '重试一键升级';
      return;
    }
    banner.dataset.state = 'done';
    secText.textContent = `✓ 新版 v${result.updatedVersion || updateManifest.latestVersion} 签名核验并替换完成，正在自动重启 Inklet...`;
    pctEl.textContent = '100%';
    fillEl.style.width = '100%';
    nowBtn.textContent = '正在重启新版...';
    if (!result.relaunching) {
      updatingSelf = false;
      laterBtn.disabled = false;
      closeIcon.disabled = false;
    }
  } catch (error) {
    updatingSelf = false;
    banner.dataset.state = 'error';
    secText.textContent = '⚠ ' + (error?.message || '升级过程发生异常，请点击前往官方发布页手动下载。');
    pctEl.hidden = true;
    trackEl.hidden = true;
    laterBtn.disabled = false;
    closeIcon.disabled = false;
    nowBtn.disabled = false;
    nowBtn.textContent = '重试一键升级';
  }
}
function closeToolbarMenus() {
  for (const menu of document.querySelectorAll('.toolbar-menu')) menu.hidden = true;
  for (const trigger of document.querySelectorAll('[data-action="heading-menu-toggle"],[data-action="insert-menu-toggle"]')) {
    trigger.setAttribute('aria-expanded', 'false');
    trigger.classList.remove('active');
  }
}
function toggleToolbarMenu(menuId, triggerSelector) {
  const menu = find(menuId);
  const trigger = find(triggerSelector);
  const shouldOpen = menu ? menu.hidden : false;
  closeToolbarMenus();
  if (menu && shouldOpen) {
    menu.hidden = false;
    trigger?.setAttribute('aria-expanded', 'true');
    trigger?.classList.add('active');
  }
}
function copyOutlineSectionByFrom(targetFrom = null) {
  const headings = outlineOf(richEditor.parsed);
  if (!headings.length) {
    toast('当前文档没有可复制的标题章节', true);
    return null;
  }
  let target = null;
  if (Number.isInteger(targetFrom) && targetFrom >= 0) {
    target = headings.find(h => h.from === targetFrom) || { from: targetFrom };
  } else {
    const activeFrom = Number(activeOutlineItem?.dataset?.outlineFrom);
    if (Number.isInteger(activeFrom) && activeFrom >= 0) {
      target = headings.find(h => h.from === activeFrom) || null;
    }
    if (!target) {
      const curPos = Math.max(0, Number(selection?.from) || 0);
      for (let i = headings.length - 1; i >= 0; i--) {
        if (headings[i].from <= curPos) { target = headings[i]; break; }
      }
      if (!target) target = headings[0];
    }
  }
  const sec = extractHeadingSectionMarkdown(documentSession.source, richEditor.parsed, target);
  if (!sec || !sec.markdown) {
    toast('未能提取当前章节 Markdown', true);
    return null;
  }
  window.__lastCopiedSectionMarkdown = sec.markdown;
  try { navigator.clipboard?.writeText?.(sec.markdown).catch(() => {}); } catch {}
  toast(`已复制「${sec.heading?.text || '当前章节'}」含子章节 Markdown`);
  return sec;
}
async function action(name, payload = {}) {
  if (embeddingSave) return;
  if (incomingTransfer || detaching || draggingFile) return;
  if (name === 'cancel-workspace-close') { workspaceCloseDialog.close(); return; }
  if (workspaceBusy || closingWorkspace) return;
  if (name === 'heading-menu-toggle') { toggleToolbarMenu('#heading-menu', '[data-action="heading-menu-toggle"]'); return; }
  if (name === 'insert-menu-toggle') { toggleToolbarMenu('#insert-menu', '[data-action="insert-menu-toggle"]'); return; }
  if (name === 'table-more-toggle') {
    const isOpen = find('#table-tools')?.dataset.moreOpen === 'true';
    setTableMoreMenuOpen(!isOpen);
    return;
  }
  if (Object.prototype.hasOwnProperty.call(TABLE_SECONDARY_ACTION_CATALOG, name)) {
    recordRecentTableSecondaryAction(name);
  }
  closeToolbarMenus();
  if (name === 'toggle-bookmark') { toggleBookmarkAtSelection(); return; }
  if (name === 'row-move-up' || name === 'row-move-down') {
    const moved = richEditor.format(name);
    if (moved) {
      syncTableToolsState();
      toast(name === 'row-move-up' ? '已将当前行上移' : '已将当前行下移');
    } else {
      toast(name === 'row-move-up' ? '当前行已在顶部，无法继续上移' : '当前行已在底部，无法继续下移', true);
    }
    return;
  }
  if (name === 'column-move-left' || name === 'column-move-right') {
    const moved = richEditor.format(name);
    if (moved) {
      syncTableToolsState();
      toast(name === 'column-move-left' ? '已将当前列左移' : '已将当前列右移');
    } else {
      toast(name === 'column-move-left' ? '当前列已在最左侧，无法继续左移' : '当前列已在最右侧，无法继续右移', true);
    }
    return;
  }
  if (name === 'jump-back') { navigateJumpHistory(-1); return; }
  if (name === 'jump-forward') { navigateJumpHistory(1); return; }
  if (name === 'reading-start' || name === 'reading-return') {
    recordJumpCheckpoint();
    await readingTracker.flush().catch(() => {});
    if (name === 'reading-return' && !readingTracker.previous) return;
    await moveToReadingPosition(name === 'reading-start' ? null : readingTracker.previous);
    readingTracker.intent(); readingTracker.moved();
    return;
  }
  if (name === 'save-workspace') return saveWorkspace();
  if (name === 'retry-images') return reloadDocumentImages();
  if (name === 'dismiss-images') { find('#image-access').hidden = true; return; }
  if (name === 'detach-file') return detachDocument();
  if (name === 'close-workspace') return closeDocuments(workspaceEntries().map(entry => entry.id));
  if (name === 'search-results-close') { settings.searchResults = false; applySettings(); return; }
  if (name === 'open-mindmap') { openOutlineMindmap(); return; }
  if (name === 'close-mindmap') { find('#mindmap-dialog').close(); return; }
  if (name === 'copy-doc-rich') { find('#export-dialog').close(); await copyMarkdownAsRichText(documentSession.source); return; }
  if (name === 'open-share-card') { await openShareCardDialog(documentSession.source.slice(Math.min(selection.from, selection.to), Math.max(selection.from, selection.to))); return; }
  if (name === 'share-card-close') { find('#share-card-dialog').close(); return; }
  if (name === 'share-card-copy-rich') { await copyMarkdownAsRichText(shareCardMarkdown); return; }
  if (name === 'share-card-download') { await exportShareCardPng(); return; }
  if (name === 'command-palette') { openCommandPalette(''); return; }
  if (name === 'command-palette-close') { find('#command-palette-dialog')?.close(); return; }
  if (name === 'toggle-toolbar-compact') { settings.toolbarCompact = !settings.toolbarCompact; applySettings(); return; }
  if (name === 'toggle-word-stats') { openWordStatsPopover(null); return; }
  if (name === 'close-word-stats') { closeWordStatsPopover(); return; }
  if (name === 'toggle-highlight-index') { openHighlightIndexPopover(null); return; }
  if (name === 'close-highlight-index') { closeHighlightIndexPopover(); return; }
  if (name === 'copy-highlights-markdown') { await copyHighlightsAsMarkdown(); return; }
  if (name === 'open-folder') { await openMountedFolder(); return; }
  if (name === 'close-folder') { await closeMountedFolder(); return; }
  if (name === 'folder-refresh') { await refreshAllExpandedFolderDirectories(); toast('目录树已刷新'); return; }
  if (name === 'folder-new-file') { promptCreateFolderEntry(mountedFolderState.rootPath, 'file'); return; }
  if (name === 'folder-new-dir') { promptCreateFolderEntry(mountedFolderState.rootPath, 'directory'); return; }
  if (name === 'table-copy-row') { await copyActiveTableRow(); return; }
  if (name === 'table-duplicate-row') {
    const duplicated = richEditor.format('table-duplicate-row');
    syncTableToolsState();
    toast(duplicated ? '已在下方克隆当前行（Ctrl+Z 可撤销）' : '请先将光标定位在表格行内', !duplicated);
    return;
  }
  if (name === 'table-copy-column') { await copyActiveTableColumn(); return; }
  if (name === 'task-toggle-all') {
    if (activePane === 'rich' && settings.rich) {
      const richRes = richEditor.format('task-toggle-all');
      if (richRes) {
        toast(richRes.checked
          ? `已勾选全部任务（共更新 ${richRes.count} 项，Ctrl+Z 可撤销）`
          : `已重置全部任务为未完成（共更新 ${richRes.count} 项，Ctrl+Z 可撤销）`);
        return;
      }
    }
    const toggled = toggleMarkdownTaskListAll(documentSession.source, selection.from);
    if (!toggled) {
      toast('当前文档没有可批量切换的待办任务列表', true);
      return;
    }
    changeDocument(toggled.change, 'command');
    richEditor.flush();
    selection = { from: toggled.cursor, to: toggled.cursor };
    setSelection(toggled.cursor, toggled.cursor);
    if (activePane === 'source' && settings.source) sourceEditor.focus();
    else if (settings.rich) richEditor.focus();
    toast(toggled.checked
      ? `已勾选全部任务（共更新 ${toggled.count} 项，Ctrl+Z 可撤销）`
      : `已重置全部任务为未完成（共更新 ${toggled.count} 项，Ctrl+Z 可撤销）`);
    return;
  }
  if (name === 'task-due-today') {
    const todayIso = formatLocalIsoDate();
    if (activePane === 'rich' && settings.rich) {
      const richRes = richEditor.toggleActiveTaskDueDate(todayIso);
      if (richRes) {
        const pmSel = richEditor.view?.state?.selection;
        if (pmSel) {
          const nextPos = richEditor.resolveLiveSourcePos(richEditor.view.state.doc, pmSel.from, 1);
          selection = { from: nextPos, to: nextPos };
        }
        toast(richRes.action === 'removed' ? '已移除任务今日截止标记（Ctrl+Z 可撤销）' : `已标记今日截止 📅 ${richRes.date}（Ctrl+Z 可撤销）`);
        return;
      }
    }
    const toggled = toggleMarkdownTaskDueDate(documentSession.source, selection.from, todayIso);
    if (!toggled) {
      toast('请先将光标定位在待办任务行 (`- [ ] ...`) 内', true);
      return;
    }
    changeDocument(toggled.change, 'command');
    richEditor.flush();
    selection = { from: toggled.cursor, to: toggled.cursor };
    setSelection(toggled.cursor, toggled.cursor);
    if (activePane === 'source' && settings.source) sourceEditor.focus();
    else if (settings.rich) richEditor.focus();
    toast(toggled.action === 'removed' ? '已移除任务今日截止标记（Ctrl+Z 可撤销）' : `已标记今日截止 📅 ${toggled.date}（Ctrl+Z 可撤销）`);
    return;
  }
  if (name === 'task-sort-completed') {
    const sorted = richEditor.format('task-sort-completed');
    toast(sorted > 0 ? `已将 ${sorted} 项已完成任务沉底排至末尾（Ctrl+Z 可撤销）` : '当前任务列表无需沉底排序', !(sorted > 0));
    return;
  }
  if (name === 'task-prune-completed') {
    const pruned = richEditor.format('task-prune-completed');
    toast(pruned > 0 ? `已清理 ${pruned} 项已完成任务（Ctrl+Z 可撤销）` : '当前没有可清理的已完成任务', !(pruned > 0));
    return;
  }
  if (name === 'table-clear-row') {
    const cleared = richEditor.format('table-clear-row');
    syncTableToolsState();
    toast(cleared ? '已清空当前行内容（保留行结构，可 Ctrl+Z 撤销）' : '当前行没有可清空的内容', !cleared);
    return;
  }
  if (name === 'table-compact-empty-rows') {
    const removed = richEditor.format('table-compact-empty-rows');
    syncTableToolsState();
    toast(removed > 0 ? `已移除表内 ${removed} 行空白数据行（可 Ctrl+Z 撤销）` : '当前表格没有多余的空白数据行', !(removed > 0));
    return;
  }
  if (name === 'table-format-numbers') {
    const count = richEditor.format('table-format-numbers');
    syncTableToolsState();
    toast(count > 0 ? `已将当前列 ${count} 个数值格式化为千分位（可 Ctrl+Z 撤销）` : '当前列没有需要千分位格式化的数字', !(count > 0));
    return;
  }
  if (name === 'table-code-column') {
    if (pinnedTableContext && richEditor?.view) {
      const ctxNow = richEditor.findActiveTableContext();
      if (!ctxNow && pinnedTableContext.tablePos < richEditor.view.state.doc.content.size) {
        const resOp = richEditor.toggleActiveTableColumnCodeWrap(pinnedTableContext);
        const applied = resOp.cmd(richEditor.view.state, richEditor.view.dispatch);
        syncTableToolsState();
        if (applied) {
          const r = resOp.getResult();
          toast(r.wrapped
            ? `已为当前列 ${r.count} 个单元格添加行内代码标记（可 Ctrl+Z 撤销）`
            : `已移除当前列 ${r.count} 个单元格的行内代码标记（可 Ctrl+Z 撤销）`);
          return;
        }
      }
    }
    const res = richEditor.format('table-code-column');
    syncTableToolsState();
    if (res && res.count > 0) {
      toast(res.wrapped
        ? `已为当前列 ${res.count} 个单元格添加行内代码标记（可 Ctrl+Z 撤销）`
        : `已移除当前列 ${res.count} 个单元格的行内代码标记（可 Ctrl+Z 撤销）`);
    } else {
      toast('当前列没有可切换行内代码标记的文本单元格', true);
    }
    return;
  }
  if (name === 'table-affix-column') {
    const editor = find('#table-affix-editor');
    const nextOpen = Boolean(editor?.hidden);
    setTableAffixEditorOpen(nextOpen, nextOpen);
    return;
  }
  if (name === 'table-affix-cancel') {
    setTableAffixEditorOpen(false);
    richEditor.focus();
    return;
  }
  if (name === 'table-case-column' || name === 'table-case-upper' || name === 'table-case-lower' || name === 'table-case-title' || name === 'table-trim-column') {
    const modeLabels = { upper: '全大写', lower: '全小写', title: '首字母大写', trim: '清理多余空白' };
    let res = null;
    if (pinnedTableContext && richEditor?.view && !richEditor.findActiveTableContext() && pinnedTableContext.tablePos < richEditor.view.state.doc.content.size) {
      res = richEditor.format(name, { ctxOverride: pinnedTableContext });
    } else {
      res = richEditor.format(name);
    }
    syncTableToolsState();
    if (res && res.count > 0) {
      const label = modeLabels[res.mode] || '大小写转换';
      toast(res.mode === 'trim'
        ? `已清理当前列 ${res.count} 个单元格的多余空白（可 Ctrl+Z 撤销）`
        : `已将当前列 ${res.count} 个单元格转为${label}（可 Ctrl+Z 撤销）`);
    } else {
      toast(name === 'table-trim-column' ? '当前列没有需要清理多余空白的单元格' : '当前列没有可转换大小写的英文文本单元格', true);
    }
    return;
  }
  if (name === 'table-swap-header') {
    const swapped = richEditor.format('table-swap-header');
    syncTableToolsState();
    toast(swapped ? '已互换表头与首行数据（可 Ctrl+Z 撤销）' : '当前表格无法互换首行与表头', !swapped);
    return;
  }
  if (name === 'table-transpose') {
    const transposed = richEditor.format('table-transpose');
    syncTableToolsState();
    toast(transposed ? '已完成表格行列转置（可 Ctrl+Z 撤销）' : '当前表格无法转置（至少需 2 列且无合并单元格）', !transposed);
    return;
  }
  if (name === 'table-unify-align') {
    const aligned = richEditor.format('table-unify-align');
    syncTableToolsState();
    const alignLabels = { left: '左对齐', center: '居中对齐', right: '右对齐' };
    toast(aligned ? `已将全表列统一设为${alignLabels[aligned] || '左对齐'}（可 Ctrl+Z 撤销）` : '请先将光标放入表格内', !aligned);
    return;
  }
  if (name === 'table-align-all-left' || name === 'table-align-all-center' || name === 'table-align-all-right') {
    const target = name.slice('table-align-all-'.length);
    const done = richEditor.format(name);
    syncTableToolsState();
    const alignLabels = { left: '左对齐', center: '居中对齐', right: '右对齐' };
    toast(done ? `已将全表列统一设为${alignLabels[target]}（可 Ctrl+Z 撤销）` : '请先将光标放入表格内', !done);
    return;
  }
  if (name === 'quote-unwrap') {
    if (activePane === 'rich') {
      const unwrapped = richEditor.format('quote-unwrap');
      toast(unwrapped ? '已解除引用层级并还原为正文段落（可 Ctrl+Z 撤销）' : '当前光标不在引用块或提示块内', !unwrapped);
      return;
    }
    const src = documentSession.source;
    let blockStart = src.lastIndexOf('\n', Math.max(0, selection.from - 1)) + 1;
    let endIdx = src.indexOf('\n', selection.to);
    let blockEnd = endIdx < 0 ? src.length : endIdx;
    if (selection.from === selection.to) {
      while (blockStart > 0) {
        const prevEnd = blockStart - 1;
        const prevStart = src.lastIndexOf('\n', Math.max(0, prevEnd - 1)) + 1;
        if (!/^\s*>/.test(src.slice(prevStart, prevEnd))) break;
        blockStart = prevStart;
      }
      while (blockEnd < src.length) {
        const nextStart = blockEnd + 1;
        const nextEndIdx = src.indexOf('\n', nextStart);
        const nextEnd = nextEndIdx < 0 ? src.length : nextEndIdx;
        if (!/^\s*>/.test(src.slice(nextStart, nextEnd))) break;
        blockEnd = nextEnd;
      }
    }
    const lines = src.slice(blockStart, blockEnd).split('\n');
    if (!lines.some(l => /^\s*>/.test(l))) {
      toast('当前位置不在引用块内', true);
      return;
    }
    const stripped = [];
    lines.forEach((line, idx) => {
      const unquoted = line.replace(/^\s*>\s?/, '');
      if (idx === 0 && /^\[!(?:NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][+-]?\s*$/i.test(unquoted.trim()) && lines.length > 1) {
        return;
      }
      stripped.push(idx === 0 ? unquoted.replace(/^\[!(?:NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][+-]?[ \t]*/i, '') : unquoted);
    });
    changeDocument({ from: blockStart, to: blockEnd, insert: stripped.join('\n') }, 'command');
    richEditor.flush();
    toast('已解除引用层级并还原为正文段落（可 Ctrl+Z 撤销）');
    return;
  }
  if (name === 'quote-merge') {
    if (activePane === 'rich') {
      const merged = richEditor.format('quote-merge');
      toast(merged >= 2 ? `已合并相邻的 ${merged} 个引用块（可 Ctrl+Z 撤销）` : '当前位置附近没有可合并的相邻引用块', !(merged >= 2));
      return;
    }
    const src = documentSession.source;
    const replaced = src.replace(/(^[ \t]*>[^\r\n]*\r?\n)(?:[ \t]*\r?\n)+(?=[ \t]*>)/gm, '$1>\n');
    if (replaced === src) {
      toast('当前文档没有可合并的相邻引用块', true);
      return;
    }
    changeDocument({ from: 0, to: src.length, insert: replaced }, 'command');
    richEditor.flush();
    toast('已合并相邻引用块（可 Ctrl+Z 撤销）');
    return;
  }
  if (name === 'table-clear-column') {
    const cleared = richEditor.format('table-clear-column');
    syncTableToolsState();
    toast(cleared ? '已清空当前列数据（保留表头，可 Ctrl+Z 撤销）' : '当前列没有可清空的数据', !cleared);
    return;
  }
  if (name === 'table-copy-tsv') { await copyActiveTable('tsv'); return; }
  if (name === 'table-copy-csv') { await copyActiveTable('csv'); return; }
  if (name === 'table-copy-md') { await copyActiveTable('markdown'); return; }
  if (name === 'table-copy-stats') {
    const stats = richEditor.activeTableColumnStats();
    const detail = stats?.detailText || find('#table-col-stats')?.dataset.statsDetail;
    if (!detail) {
      toast('当前列暂无可统计数值', true);
      return;
    }
    window.__lastCopiedTableStats = detail;
    try {
      await navigator.clipboard?.writeText?.(detail);
    } catch {}
    toast('已复制数值统计摘要');
    return;
  }
  if (name === 'table-freeze-col') {
    const ctx = richEditor.findActiveTableContext() || pinnedTableContext;
    if (!ctx) {
      toast('请先将光标置于表格内再冻结首列', true);
      return;
    }
    const frozen = richEditor.toggleActiveTableFreezeFirstCol(ctx);
    syncTableToolsState();
    toast(frozen ? '已开启表格首列横向冻结（不改动 Markdown）' : '已取消表格首列冻结');
    return;
  }
  if (name === 'table-view-sort') {
    const ctx = richEditor.findActiveTableContext() || pinnedTableContext;
    const vs = richEditor.activeTableViewSortState(ctx);
    const activeCol = ctx?.columns?.[0] ?? 0;
    if (vs && vs.col !== activeCol) {
      richEditor.resetActiveTableViewSort(ctx);
      syncTableToolsState();
      toast('已恢复表格原始行序');
      return;
    }
    const next = richEditor.cycleActiveTableViewSort(ctx);
    syncTableToolsState();
    toast(next ? (next.dir === 'asc' ? '已开启只读视图升序（不改动 Markdown）' : '已切换只读视图降序（不改动 Markdown）') : '已恢复表格原始行序');
    return;
  }
  if (name === 'table-reset-colwidth') {
    if (richEditor.resetActiveTableColumnWidths(richEditor.findActiveTableContext() || pinnedTableContext)) {
      syncTableToolsState();
      toast('已恢复表格自动列宽');
    }
    return;
  }
  if (name === 'table-highlight-duplicates') {
    const ctx = richEditor.findActiveTableContext() || pinnedTableContext;
    if (!ctx) {
      toast('请先将光标放入表格内', true);
      return;
    }
    const res = richEditor.toggleActiveColumnDuplicateCheck(ctx);
    syncTableToolsState();
    if (!res || !res.active) {
      toast('已关闭当前列重复值视图标记');
    } else if (res.dupCount > 0) {
      toast(`当前列发现 ${res.dupCount} 个重复项单元格（只读标记，不改动 Markdown）`);
    } else {
      toast('当前列无重复项（只读标记，不改动 Markdown）');
    }
    return;
  }
  if (name === 'table-fill-blanks') {
    if (activePane !== 'rich' || !settings.rich) {
      toast('请切换到阅读排版视图后使用表格空白单元格填充', true);
      return;
    }
    const filled = richEditor.format('table-fill-blanks');
    syncTableToolsState();
    toast(filled > 0 ? `已为 ${filled} 个空白单元格填入「—」（可 Ctrl+Z 撤销）` : '当前表格或选区没有空白单元格', !(filled > 0));
    return;
  }
  if (name === 'table-number-column') {
    if (activePane !== 'rich' || !settings.rich) {
      toast('请切换到阅读排版视图后使用表格列自动编号', true);
      return;
    }
    const zeroPad = Boolean(payload?.shiftKey || payload?.zeroPad || payload?.mode === 'padded');
    const mode = zeroPad ? 'padded' : 'plain';
    const ctxOverride = (pinnedTableContext && richEditor?.view && !richEditor.findActiveTableContext() && pinnedTableContext.tablePos < richEditor.view.state.doc.content.size)
      ? pinnedTableContext
      : null;
    const res = richEditor.format('table-number-column', { mode, zeroPad, ctxOverride });
    syncTableToolsState();
    if (res && res.count > 0) {
      toast(`已为当前列生成 ${res.count} 行${zeroPad ? '补零' : '连续'}序号（可 Ctrl+Z 撤销）`);
    } else if (res && res.changed === false) {
      toast('当前列已是连续序号，无需更新');
    } else {
      toast('请先将光标定位在含有数据行的表格内', true);
    }
    return;
  }
  if (name === 'task-copy-pending' || name === 'task-copy-completed') {
    const mode = name === 'task-copy-completed' ? 'completed' : 'pending';
    const res = richEditor.format(name);
    if (!res) {
      toast(`当前文档没有可复制的${mode === 'completed' ? '已完成' : '未完成'}任务清单`, true);
    }
    return;
  }
  if (name === 'code-rename-title') {
    if (settings.rich) {
      const res = richEditor.format('code-rename-title', payload);
      if (res) return;
    }
    toast('请先将光标定位在阅读区代码块内', true);
    return;
  }
  if (name === 'footnote-renumber') {
    const src = documentSession.source;
    const res = renumberDocumentFootnotes(src, payload);
    if (!res || !res.changed) {
      toast(res?.count > 0 ? '全文数字脚注已按正文引用顺序排列，无需重排' : '当前文档没有可重排的数字脚注', !(res?.count > 0));
      return;
    }
    changeDocument(res.change, 'command');
    richEditor.flush();
    toast(`已按正文出现顺序重排 ${res.count} 个数字脚注编号（可 Ctrl+Z 撤销）`);
    return;
  }
  if (name === 'outline-copy-section') {
    copyOutlineSectionByFrom(payload?.from ?? null);
    return;
  }
  if (name === 'image-copy-markdown' || name === 'image-copy-html') {
    const mode = name === 'image-copy-html' ? 'html' : 'markdown';
    const target = activeImageTarget || pinnedImageTarget;
    let attrs = target?.getAttrs?.() || null;
    if (!attrs?.src && richEditor?.view) {
      const { doc, selection: pmSel } = richEditor.view.state;
      doc.nodesBetween(pmSel.from, pmSel.to, node => {
        if (!attrs?.src && node.type.name === 'image' && node.attrs?.src) {
          attrs = node.attrs;
        }
      });
      if (!attrs?.src) {
        doc.descendants(node => {
          if (!attrs?.src && node.type.name === 'image' && node.attrs?.src) {
            attrs = node.attrs;
          }
        });
      }
    }
    if (!attrs?.src) {
      toast('请先选中或悬停文档中的图片卡片', true);
      return;
    }
    const formatted = formatImageAsMarkdownOrHtml(attrs, mode);
    window.__lastCopiedImageSnippet = formatted;
    try { await navigator.clipboard?.writeText?.(formatted); } catch {}
    toast(mode === 'html' ? '已复制图片 HTML <img> 标签' : '已复制图片 Markdown');
    return;
  }
  if (name === 'search-scope-cycle') {
    const next = payload?.scope && SEARCH_SCOPES.includes(payload.scope)
      ? payload.scope
      : nextSearchScope(activeSearchScope);
    setSearchScope(next);
    return;
  }
  if (name === 'section-focus-lock') {
    const nextState = typeof payload?.enabled === 'boolean' ? payload.enabled : undefined;
    const res = richEditor.format('section-focus-lock', { enabled: nextState });
    const active = Boolean(res?.active);
    const btn = find('#pane-section-focus-button');
    if (btn) {
      btn.setAttribute('aria-pressed', String(active));
      btn.classList.toggle('active', active);
    }
    toast(active ? '已开启章节专注锁定（仅高亮当前小节，其余半透明弱化）' : '已关闭章节专注锁定');
    return;
  }
  if (name === 'export-preflight-check') {
    const dialog = find('#export-dialog');
    if (dialog && !dialog.open) {
      resetExportConfirmation();
      dialog.showModal();
    } else {
      renderExportPreflightBanner();
    }
    const report = window.__lastExportPreflightReport || inspectDocumentExportPreflight(documentSession.source, richEditor?.parsed);
    toast(report.summary, !report.ok);
    return;
  }
  if (name === 'code-format' || name === 'code-normalize-indent') {
    if (activePane === 'rich' && settings.rich) {
      const status = richEditor.format(name);
      if (status === 'formatted') toast('已格式化当前代码块（可 Ctrl+Z 撤销）');
      else if (status === 'normalized') toast('已规范代码块缩进并清理多余空白（可 Ctrl+Z 撤销）');
      else if (status === 'syntax-error') toast('代码块语法存在错误，无法自动格式化', true);
      else if (status === 'unsupported-lang') toast('当前语言仅支持「规范缩进」（JSON / YAML 支持自动格式化）', true);
      else if (status === 'unchanged') toast(name === 'code-format' ? '当前代码块已是标准 2 空格格式' : '当前代码块缩进已规范，无需调整');
      else toast('请先将光标定位在代码块内', true);
      return;
    }
    const src = documentSession.source;
    const cursor = Math.min(src.length, Math.max(0, selection.from));
    let inFence = null;
    let fenceInfo = '';
    let contentStart = -1;
    let contentEnd = -1;
    let pos = 0;
    while (pos <= src.length) {
      const nl = src.indexOf('\n', pos);
      const lineEnd = nl < 0 ? src.length : nl;
      const rawLine = src.slice(pos, lineEnd);
      const cleanLine = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
      const fm = /^[ \t]{0,3}(`{3,}|~{3,})(.*)$/.exec(cleanLine);
      if (fm) {
        const marker = fm[1];
        if (!inFence) {
          inFence = { char: marker[0], len: marker.length, start: pos };
          fenceInfo = fm[2] || '';
          contentStart = nl < 0 ? src.length : nl + 1;
        } else if (marker[0] === inFence.char && marker.length >= inFence.len && /^[ \t]*$/.test(fm[2] || '')) {
          const fenceCloseEnd = lineEnd;
          contentEnd = pos > contentStart ? (src[pos - 2] === '\r' ? pos - 2 : pos - 1) : contentStart;
          if (cursor >= inFence.start && cursor <= fenceCloseEnd) break;
          inFence = null;
          contentStart = -1;
          contentEnd = -1;
        }
      }
      if (nl < 0) {
        inFence = null;
        break;
      }
      pos = nl + 1;
    }
    if (!inFence || contentStart < 0 || contentEnd < contentStart) {
      toast('请先将光标定位在围栏代码块内', true);
      return;
    }
    const rawCode = src.slice(contentStart, contentEnd);
    const headLang = fenceInfo.replace(/\{[^}]*\}/g, ' ').trim().split(/\s+/)[0]?.toLowerCase() || '';
    if (name === 'code-format') {
      if (!canFormatStructuredCodeLanguage(headLang)) {
        toast('当前语言仅支持「规范缩进」（JSON / YAML 支持自动格式化）', true);
        return;
      }
      const formatted = formatStructuredCodeSnippet(rawCode, headLang);
      if (formatted === null) {
        toast('代码块语法存在错误，无法自动格式化', true);
        return;
      }
      if (formatted === rawCode) {
        toast('当前代码块已是标准 2 空格格式');
        return;
      }
      changeDocument({ from: contentStart, to: contentEnd, insert: formatted }, 'command');
      richEditor.flush();
      toast('已格式化当前代码块（可 Ctrl+Z 撤销）');
      return;
    }
    const normalized = normalizeCodeBlockIndentation(rawCode, 2);
    if (normalized === rawCode) {
      toast('当前代码块缩进已规范，无需调整');
      return;
    }
    changeDocument({ from: contentStart, to: contentEnd, insert: normalized }, 'command');
    richEditor.flush();
    toast('已规范代码块缩进并清理多余空白（可 Ctrl+Z 撤销）');
    return;
  }
  if (name === 'heading-promote-section' || name === 'heading-demote-section') {
    const delta = name === 'heading-promote-section' ? -1 : 1;
    if (activePane === 'rich' && settings.rich) {
      const res = richEditor.format(name);
      if (res && res.shiftedCount > 0) {
        toast(`已将当前章节共 ${res.shiftedCount} 个标题${delta < 0 ? '升级' : '降级'}（主标题现为 H${res.rootNextLevel}，可 Ctrl+Z 撤销）`);
      } else {
        toast(delta < 0 ? '当前位置不在可升级的章节内（H1 无法继续升级）' : '当前位置不在可降级的章节内（子标题已达 H6 上限）', true);
      }
      return;
    }
    const src = documentSession.source;
    const res = shiftMarkdownSectionHeadings(src, selection.from, delta);
    if (!res) {
      toast(delta < 0 ? '当前位置不在可升级的章节内（H1 无法继续升级）' : '当前位置不在可降级的章节内（子标题已达 H6 上限）', true);
      return;
    }
    changeDocument({ from: 0, to: src.length, insert: res.source }, 'command');
    richEditor.flush();
    toast(`已将当前章节共 ${res.shiftedCount} 个标题${delta < 0 ? '升级' : '降级'}（主标题现为 H${res.rootNextLevel}，可 Ctrl+Z 撤销）`);
    return;
  }
  if (name === 'task-move-up' || name === 'task-move-down') {
    const dir = name === 'task-move-up' ? -1 : 1;
    if (activePane === 'rich' && settings.rich) {
      const moved = richEditor.moveTaskListItem(dir);
      if (moved) {
        const { selection: pmSel } = richEditor.view.state;
        const nextPos = richEditor.resolveLiveSourcePos(richEditor.view.state.doc, pmSel.from, 1);
        selection = { from: nextPos, to: nextPos };
        toast(dir < 0 ? '已上移当前待办项（可 Ctrl+Z 撤销）' : '已下移当前待办项（可 Ctrl+Z 撤销）');
      } else {
        toast(dir < 0 ? '当前不在可上移的待办项内' : '当前不在可下移的待办项内', true);
      }
      return;
    }
    const src = documentSession.source;
    const moved = moveMarkdownTaskLine(src, selection.from, dir);
    if (!moved) {
      toast(dir < 0 ? '当前不在可上移的待办项内' : '当前不在可下移的待办项内', true);
      return;
    }
    changeDocument({ from: 0, to: src.length, insert: moved.source }, 'command');
    richEditor.flush();
    selection = { from: moved.cursorOffset, to: moved.cursorOffset };
    setSelection(moved.cursorOffset, moved.cursorOffset);
    sourceEditor.focus();
    toast(dir < 0 ? '已上移当前待办项（可 Ctrl+Z 撤销）' : '已下移当前待办项（可 Ctrl+Z 撤销）');
    return;
  }
  if (name === 'outline-toggle-fold-all') {
    const res = toggleOutlineFoldAll();
    if (!res.count) {
      toast('当前目录没有包含子章节的层级节点', true);
      return;
    }
    toast(res.collapsedAll
      ? `已折叠目录内全部 ${res.count} 个父章节节点（不改动原文）`
      : `已展开全部目录章节层级`);
    return;
  }
  if (name === 'code-toggle-linenos') {
    if (settings.rich) {
      const res = richEditor.format('code-toggle-linenos');
      if (res?.toggled) {
        toast(res.enabled ? '已显示当前代码块行号' : '已隐藏当前代码块行号');
        return;
      }
    }
    toast('请先将光标定位在阅读区代码块内', true);
    return;
  }
  if (name === 'code-clear-highlights') {
    if (settings.rich) {
      const res = richEditor.format('code-clear-highlights');
      if (res?.cleared) {
        toast('已清除代码块高亮行标记（可 Ctrl+Z 撤销）');
        return;
      }
    }
    toast('当前代码块没有已设置的高亮行标记', true);
    return;
  }
  if (name === 'table-dedup-column') {
    if (pinnedTableContext && richEditor?.view) {
      const ctxNow = richEditor.findActiveTableContext();
      if (!ctxNow && pinnedTableContext.tablePos < richEditor.view.state.doc.content.size) {
        const resOp = richEditor.deduplicateActiveTableColumn(pinnedTableContext);
        const applied = resOp.cmd(richEditor.view.state, richEditor.view.dispatch);
        syncTableToolsState();
        if (applied) {
          const r = resOp.getResult();
          toast(r.removedDuplicateCount > 0
            ? `已按当前列去重，移除 ${r.removedDuplicateCount} 行重复项（保留 ${r.keptBodyRowCount} 行，Ctrl+Z 可撤销）`
            : `已清理表内 ${r.removedEmptyRowCount} 行空白行（Ctrl+Z 可撤销）`);
          return;
        }
      }
    }
    const res = richEditor.format('table-dedup-column');
    syncTableToolsState();
    if (res && res.totalRemovedCount > 0) {
      toast(res.removedDuplicateCount > 0
        ? `已按当前列去重，移除 ${res.removedDuplicateCount} 行重复项（保留 ${res.keptBodyRowCount} 行，Ctrl+Z 可撤销）`
        : `已清理表内 ${res.removedEmptyRowCount} 行空白行（Ctrl+Z 可撤销）`);
    } else {
      toast('当前列没有重复数据行（所有非空值均已唯一）', true);
    }
    return;
  }
  if (name === 'callout-default-fold') {
    if (activePane === 'rich' && settings.rich) {
      const res = richEditor.format('callout-default-fold');
      if (res) {
        const modeText = res.foldSign === '+'
          ? `默认展开 ([!${res.badge}]+)`
          : res.foldSign === '-'
            ? `默认收起 ([!${res.badge}]-)`
            : `标准常驻 ([!${res.badge}])`;
        toast(`提示块折叠状态已切换为：${modeText}（可 Ctrl+Z 撤销）`);
        return;
      }
    }
    const src = documentSession.source;
    const lineStart = src.lastIndexOf('\n', Math.max(0, selection.from - 1)) + 1;
    const nl = src.indexOf('\n', selection.from);
    const lineEnd = nl < 0 ? src.length : nl;
    const line = src.slice(lineStart, lineEnd);
    const m = /^([ \t]*>[ \t]*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\])([+-])?(.*)$/i.exec(line);
    if (!m) {
      toast('请先将光标定位在提示块 ([!NOTE] 等) 内', true);
      return;
    }
    const nextSign = nextCalloutFoldModifier(m[3] || '');
    const badge = m[2].toUpperCase();
    const replaced = `${m[1]}${nextSign}${m[4] || ''}`;
    changeDocument({ from: lineStart, to: lineEnd, insert: replaced }, 'command');
    richEditor.flush();
    const modeText = nextSign === '+'
      ? `默认展开 ([!${badge}]+)`
      : nextSign === '-'
        ? `默认收起 ([!${badge}]-)`
        : `标准常驻 ([!${badge}])`;
    toast(`提示块折叠状态已切换为：${modeText}（可 Ctrl+Z 撤销）`);
    return;
  }
  if (name === 'callout-rename-title') {
    if (settings.rich) {
      const started = richEditor.format('callout-rename-title');
      if (started) return;
    }
    toast('请先将光标定位在阅读区提示块内（或直接双击提示块标题文字）', true);
    return;
  }
  if (name === 'code-copy-details' || name === 'code-copy-quote') {
    if (activePane === 'rich' && settings.rich) {
      const res = richEditor.format(name);
      if (res?.copied) return;
    }
    const src = documentSession.source;
    const cursor = Math.min(src.length, Math.max(0, selection.from));
    let inFence = null;
    let fenceInfo = '';
    let contentStart = -1;
    let contentEnd = -1;
    let pos = 0;
    while (pos <= src.length) {
      const nl = src.indexOf('\n', pos);
      const lineEnd = nl < 0 ? src.length : nl;
      const rawLine = src.slice(pos, lineEnd);
      const cleanLine = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
      const fm = /^[ \t]{0,3}(`{3,}|~{3,})(.*)$/.exec(cleanLine);
      if (fm) {
        const marker = fm[1];
        if (!inFence) {
          inFence = { char: marker[0], len: marker.length, start: pos };
          fenceInfo = fm[2] || '';
          contentStart = nl < 0 ? src.length : nl + 1;
        } else if (marker[0] === inFence.char && marker.length >= inFence.len && /^[ \t]*$/.test(fm[2] || '')) {
          const fenceCloseEnd = lineEnd;
          contentEnd = pos > contentStart ? (src[pos - 2] === '\r' ? pos - 2 : pos - 1) : contentStart;
          if (cursor >= inFence.start && cursor <= fenceCloseEnd) break;
          inFence = null;
          contentStart = -1;
          contentEnd = -1;
        }
      }
      if (nl < 0) {
        inFence = null;
        break;
      }
      pos = nl + 1;
    }
    if (!inFence || contentStart < 0 || contentEnd < contentStart) {
      toast('请先将光标定位在代码块内', true);
      return;
    }
    const rawCode = src.slice(contentStart, contentEnd);
    const snippet = name === 'code-copy-quote'
      ? formatCodeBlockAsBlockquote(rawCode, fenceInfo)
      : formatCodeBlockAsCollapsible(rawCode, fenceInfo);
    window.__lastCopiedCode = snippet;
    try { await navigator.clipboard?.writeText?.(snippet); } catch {}
    toast(name === 'code-copy-quote' ? '已复制为 > 引用代码块到剪贴板' : '已复制为 <details> 折叠代码块到剪贴板');
    return;
  }
  if (name === 'task-filter-pending') {
    if (settings.rich) {
      const res = richEditor.toggleTaskListPendingFilter();
      if (res) {
        if (res.noop) {
          toast('当前任务列表尚无已完成项，无需隐藏', true);
        } else {
          toast(res.pendingOnly
            ? `已开启「仅看未完成」只读视图（暂时隐藏 ${res.completed} 项已完成任务，不改动原文）`
            : `已恢复显示本列表全部 ${res.total} 项任务`);
        }
        return;
      }
    }
    toast('当前文档没有可筛选的待办任务列表', true);
    return;
  }
  if (name === 'fold-all-headings') {
    const richCount = settings.rich ? richEditor.foldAllHeadings() : 0;
    const srcCount = settings.source && (!settings.rich || activePane === 'source') ? await sourceEditor.foldAllBlocks() : 0;
    const count = Math.max(richCount, srcCount);
    toast(count > 0 ? `已收起 ${count} 个章节或代码段（不改动原文）` : '当前文档没有可收起的章节');
    return;
  }
  if (name === 'unfold-all-headings') {
    const richCount = settings.rich ? richEditor.unfoldAllHeadings() : 0;
    const srcCount = settings.source ? await sourceEditor.unfoldAllBlocks() : 0;
    const count = Math.max(richCount, srcCount);
    toast(count > 0 ? `已展开全部 ${count} 个章节或代码段` : '当前没有已收起的章节');
    return;
  }
  if (name === 'extract-embedded-images') { await handleExtractEmbeddedImages(); return; }
  if (name === 'scan-orphan-assets') { await handleScanOrphanAssets(); return; }
  if (name === 'asset-cleanup-close') { pendingOrphanScan = null; find('#asset-cleanup-dialog')?.close(); return; }
  if (name === 'asset-cleanup-confirm') { await handleConfirmDeleteOrphans(); return; }
  if (name === 'format-typography') { runFormatDocumentTypography(); return; }
  if (name === 'snapshot-record') { await handleRecordManualSnapshot(); return; }
  if (name === 'snapshot-restore') { handleRestoreSelectedSnapshot(); return; }
  if (name === 'snapshot-view-mode') { toggleSnapshotDiffViewMode(); return; }
  if (name === 'highlight-nav-prev') { navigateHighlightStep(-1); return; }
  if (name === 'highlight-nav-next') { navigateHighlightStep(1); return; }
  if (name === 'open-workspace-marks') { await openWorkspaceMarksHub(); return; }
  if (name === 'copy-workspace-highlights-markdown') { await copyWorkspaceHighlightsAsMarkdown(); return; }
  if (name === 'diagram-prev') { await stepImageGallery(-1); return; }
  if (name === 'diagram-next') { await stepImageGallery(1); return; }
  if (name === 'diagram-rotate') { rotateDiagramImage90(); return; }
  if (name === 'diagram-backdrop') { cycleDiagramBackdrop(); return; }
  if (name === 'diagram-copy-png') { if (currentDiagramCode) await copyRenderedGraphicAsPng('mermaid', currentDiagramCode); return; }
  if (name === 'diagram-export-svg') { await exportCurrentDiagram('svg'); return; }
  if (name === 'diagram-export-png') { await exportCurrentDiagram('png'); return; }
  if (name === 'diagram-close') { find('#diagram-dialog').close(); return; }
  if (name === 'diagram-source') { const edit = diagramEdit; find('#diagram-dialog').close(); edit?.(); return; }
  if (['diagram-zoom-in', 'diagram-zoom-out', 'diagram-fit'].includes(name)) {
    diagramZoom = name === 'diagram-fit' ? Math.max(.25, Math.min(4, (find('#diagram-viewport').clientWidth - 40) / (diagramSize?.width || find('#diagram-viewport').clientWidth - 40))) : Math.max(.25, Math.min(4, diagramZoom * (name === 'diagram-zoom-in' ? 1.25 : .8)));
    resizeDiagramPreview(); return;
  }
  if (name === 'new') return newDocument();
  if (name === 'open') return openDocument();
  if (name === 'open-history') return showOpenHistory();
  if (name === 'save') return save();
  if (name === 'save-as') return save(true);
  if (name === 'undo' || name === 'redo') return history(name);
  if (name === 'source') { settings.source = true; settings.rich = false; activePane = 'source'; applySettings(); return; }
  if (name === 'view-split') { settings.source = true; settings.rich = true; applySettings(); return; }
  if (name === 'rich' || name === 'close-source') { settings.source = false; settings.rich = true; activePane = 'rich'; applySettings(); return; }
  if (['sidebar', 'focus', 'typewriter'].includes(name)) { settings[name] = !settings[name]; applySettings(); return; }
  if (name === 'settings') {
    applySettings(false);
    setSettingsExpandAll(false, null);
    find('#settings-dialog').showModal();
    find('#settings-dialog .settings-content').scrollTop = 0;
    return;
  }
  if (name === 'settings-accordion-all') {
    setSettingsExpandAll(!settingsExpandAll, null);
    return;
  }
  if (name === 'about') {
    syncUpdateIndicators();
    find('#about-dialog').showModal();
    return;
  }
  if (name === 'open-release-page') {
    const targetUrl = updateManifest?.webUrl || defaultReleasePageUrl;
    await call('external', { url: targetUrl });
    return;
  }
  if (name === 'check-update') return handleCheckUpdate(true);
  if (name === 'open-update-modal') {
    if (updateManifest?.latestVersion) openUpdateModal(updateManifest);
    else await handleCheckUpdate(true);
    return;
  }
  if (name === 'update-later') {
    if (!updatingSelf) find('#update-dialog')?.close('cancel');
    return;
  }
  if (name === 'update-now') return handleApplyUpdate();
  if (name === 'shortcuts') {
    renderShortcuts(settings.shortcuts);
    find('#shortcuts-dialog').showModal();
    return;
  }
  if (name === 'shortcuts-reset') { renderShortcuts({}); return; }
  if (name === 'code-colors-reset') {
    settings.codeColors = { ...settings.codeColors };
    delete settings.codeColors[codeColorScope];
    applySettings(); return;
  }
  if (name === 'shortcuts-save') {
    const shortcuts = Object.fromEntries([...document.querySelectorAll('[data-shortcut-command]')].map(input => [input.dataset.shortcutCommand, input.value]));
    const error = validateShortcuts(shortcuts);
    if (error) {
      const label = shortcutCommands.find(command => command.id === error.command)?.label;
      const other = shortcutCommands.find(command => command.id === error.other)?.label;
      find('#shortcut-error').textContent = error.reason === 'duplicate' ? `${label} 与 ${other} 的快捷键重复。` : error.reason === 'reserved' ? `${label} 使用了系统或文本编辑保留键。` : `${label} 需要 Ctrl/Alt 组合键或 F1-F12。`;
      return;
    }
    settings.shortcuts = Object.fromEntries(shortcutCommands.filter(command => shortcuts[command.id] !== command.shortcut).map(command => [command.id, shortcuts[command.id]]));
    applySettings();
    find('#shortcuts-dialog').close();
    toast('快捷键已保存');
    return;
  }
  if (name === 'default-app') { await call('registerDefault'); toast('已打开 Windows 默认应用设置'); return; }
  if (name === 'unify-theme') { settings.leftTheme = settings.rightTheme; applySettings(); return; }
  if (name === 'zoom-reset') { settings.fontSize = 18; applySettings(); return; }
  if (name === 'zoom-in' || name === 'zoom-out') { settings.fontSize = Math.max(14, Math.min(24, settings.fontSize + (name === 'zoom-in' ? 1 : -1))); applySettings(); return; }
  if (name === 'toggle-replace') {
    const replaceLine = find('#search-replace-line');
    const toggleBtn = find('[data-action="toggle-replace"]');
    if (replaceLine && toggleBtn) {
      const nextHidden = !replaceLine.hidden;
      replaceLine.hidden = nextHidden;
      toggleBtn.setAttribute('aria-expanded', String(!nextHidden));
      toggleBtn.classList.toggle('collapsed', nextHidden);
      if (!find('#table-tools').hidden) requestAnimationFrame(syncTableToolsState);
    }
    return;
  }
  if (name === 'read-aloud') { toggleReadAloud(); return; }
  if (name === 'speak-selection') { speakSelectedRange(); return; }
  if (name === 'speech-preview') { speechController.previewVoice(); return; }
  if (name === 'speech-toggle') { speechController.toggle(); return; }
  if (name === 'speech-prev') { speechController.step(-1, true); return; }
  if (name === 'speech-next') { speechController.step(1, true); return; }
  if (name === 'speech-stop') { speechController.stop(); return; }
  if (name === 'search') return toggleSearch(true);
  if (name === 'search-close') return toggleSearch(false);
  if (name === 'next' || name === 'previous') return nextMatch(name === 'next' ? 1 : -1);
  if (name === 'replace') return replaceCurrent();
  if (name === 'replace-all') return replaceAll();
  if (name === 'clear-highlight') return paint(null);
  if (name === 'edit-close') { find('#edit-dialog').close(); return; }
  if (name === 'image-close') { find('#image-dialog').close(); return; }
  if (name === 'image') {
    pendingImageInsertTarget = captureCurrentImageInsertTarget();
    find('#image-input').click();
    return;
  }
  if (name === 'table') return tableDialog();
  if (name === 'math') return openCodeDialog('math_block', 'E = mc^2', text => insert('\n\n$$\n' + text + '\n$$\n\n'));
  if (name === 'diagram') return openCodeDialog('mermaid', 'flowchart LR\n  A[开始] --> B[完成]', text => insert('\n\n```mermaid\n' + text + '\n```\n\n'));
  if (name === 'code-block') return openCodeDialog('code', '', (text, language) => insert('\n\n```' + (language === 'plaintext' ? '' : language) + '\n' + text + '\n```\n\n'));
  if (name === 'link') return openCodeDialog('link', 'https://', url => {
    if (!/^https?:\/\/[^\s<>]+$/i.test(url)) { toast('请输入有效的 HTTP 或 HTTPS 地址。', true); return; }
    insert('[' + (documentSession.source.slice(selection.from, selection.to) || '链接') + '](<' + url + '>)');
  });
  if (name === 'print') { resetExportConfirmation(); find('#export-dialog').showModal(); return; }
  if (name === 'external-view' && externalSnapshot) {
    externalPreviewSnapshot = externalSnapshot;
    find('#external-preview').value = externalPreviewSnapshot.text;
    find('#external-dialog').showModal();
    return;
  }
  if (name === 'external-save-as') return save(true);
  if (name === 'external-adopt' && externalPreviewSnapshot && !externalRefreshBusy) {
    const data = externalPreviewSnapshot;
    externalPreviewSnapshot = null;
    externalRefreshBusy = true;
    find('#external-dialog').close();
    try { await adoptExternal(data); }
    finally { externalRefreshBusy = false; queueExternalRefresh(); }
    return;
  }
  if (name === 'export-close') { exportController?.abort(); find('#export-dialog').close(); return; }
  if (name === 'document') { richEditor.focus(); return; }
  format(name);
}
document.addEventListener('pointerdown', event => {
  const file = event.target.closest('[data-document-open]');
  if (multipleWindows && file && event.button === 0 && !incomingTransfer && !detaching) dragCandidate = { id: file.dataset.documentOpen, x: event.clientX, y: event.clientY };
  if (event.target.closest('.toolbar,.selection-tools,.table-tools,.link-tools-bar,.image-tools') && !event.target.closest('.table-affix-input,.selection-note-input')) event.preventDefault();
  if (!event.target.closest('.selection-tools')) {
    find('#selection-tools').hidden = true;
    const noteEditor = find('#selection-note-editor');
    if (noteEditor) noteEditor.hidden = true;
  }
  if (!event.target.closest('.link-tools, #rich-editor a[href]')) hideLinkTools();
  if (!event.target.closest('.image-tools, #rich-editor img.document-image')) hideImageTools(true);
});
document.addEventListener('mousedown', event => {
  if (event.target.closest('.toolbar,.selection-tools,.table-tools,.link-tools-bar,.image-tools') && !event.target.closest('.table-affix-input,.selection-note-input')) event.preventDefault();
});
document.addEventListener('pointermove', event => {
  if (!dragCandidate || !(event.buttons & 1) || draggingFile || Math.hypot(event.clientX - dragCandidate.x, event.clientY - dragCandidate.y) < 8) return;
  const candidate = dragCandidate; dragCandidate = null;
  if (workspaceBusy || composing || saving || closingWorkspace || imageImportBusy || externalRefreshBusy || exportController) return;
  draggingFile = true;
  suppressWorkspaceClickUntil = performance.now() + 1000;
  event.preventDefault();
  call('dragDocument', { documentId: candidate.id }).then(async result => {
    draggingFile = false;
    suppressWorkspaceClickUntil = performance.now() + 350;
    if (result?.outside) await detachDocument(candidate.id, { x: result.x, y: result.y });
  }).catch(showError).finally(() => { draggingFile = false; resumeDocumentSwitch(); });
});
document.addEventListener('pointerup', () => { dragCandidate = null; });
document.addEventListener('pointercancel', () => { dragCandidate = null; });
document.addEventListener('dragstart', event => { if (multipleWindows && event.target.closest('[data-document-open]')) event.preventDefault(); });
let settingsExpandAll = false;
function setSettingsExpandAll(expandAll, activeSection = null) {
  settingsExpandAll = expandAll === true;
  const toggleBtn = find('[data-action="settings-accordion-all"]');
  if (toggleBtn) {
    toggleBtn.setAttribute('aria-pressed', String(settingsExpandAll));
    toggleBtn.textContent = settingsExpandAll ? '全部折叠' : '展开全部';
  }
  const accordions = [...document.querySelectorAll('#settings-dialog .settings-accordion')];
  if (settingsExpandAll) {
    for (const item of accordions) item.open = true;
  } else if (activeSection === null) {
    for (const item of accordions) item.open = false;
  } else {
    const target = accordions.find(item => item.dataset.accordion === activeSection) || accordions.find(item => item.open) || accordions[0];
    for (const item of accordions) item.open = item === target;
  }
}
for (const group of document.querySelectorAll('#settings-dialog .settings-accordion')) {
  group.addEventListener('toggle', () => {
    const accordions = [...document.querySelectorAll('#settings-dialog .settings-accordion')];
    const toggleBtn = find('[data-action="settings-accordion-all"]');
    if (accordions.every(item => item.open)) {
      settingsExpandAll = true;
      if (toggleBtn) { toggleBtn.setAttribute('aria-pressed', 'true'); toggleBtn.textContent = '全部折叠'; }
      return;
    }
    if (group.open && !settingsExpandAll) {
      for (const other of accordions) {
        if (other !== group && other.open) other.open = false;
      }
    }
    if (!accordions.some(item => item.open) && settingsExpandAll) {
      settingsExpandAll = false;
      if (toggleBtn) { toggleBtn.setAttribute('aria-pressed', 'false'); toggleBtn.textContent = '展开全部'; }
    }
  });
}
find('#settings-dialog .settings-content').addEventListener('focusin', event => {
  if (event.target.closest('summary')) return;
  const group = event.target.closest('.settings-accordion');
  if (group && !group.open) group.open = true;
});
find('#outline-filter-input')?.addEventListener('input', event => {
  outlineFilterQuery = event.target.value;
  applyOutlineVisibility();
});
find('#command-palette-input')?.addEventListener('input', () => {
  commandPaletteActiveIndex = 0;
  renderCommandPaletteList();
});
find('#command-palette-input')?.addEventListener('keydown', event => {
  if (event.key === 'ArrowDown') {
    event.preventDefault();
    if (commandPaletteCurrentItems.length) {
      commandPaletteActiveIndex = (commandPaletteActiveIndex + 1) % commandPaletteCurrentItems.length;
      renderCommandPaletteList();
    }
  } else if (event.key === 'ArrowUp') {
    event.preventDefault();
    if (commandPaletteCurrentItems.length) {
      commandPaletteActiveIndex = (commandPaletteActiveIndex - 1 + commandPaletteCurrentItems.length) % commandPaletteCurrentItems.length;
      renderCommandPaletteList();
    }
  } else if (event.key === 'Enter') {
    event.preventDefault();
    executeCommandPaletteItem(commandPaletteActiveIndex);
  }
});
find('#command-palette-dialog')?.addEventListener('click', event => {
  if (event.target === find('#command-palette-dialog')) {
    find('#command-palette-dialog').close();
  }
});
find('#mounted-folder-toggle')?.addEventListener('click', () => {
  mountedFolderState.sectionCollapsed = !mountedFolderState.sectionCollapsed;
  renderMountedFolderTree();
});
find('#mounted-folder-tree')?.addEventListener('contextmenu', event => {
  const row = event.target.closest('.folder-tree-row');
  if (!row) return;
  event.preventDefault();
  openFolderContextMenuAt({
    path: row.dataset.treePath,
    kind: row.dataset.treeKind,
    name: row.dataset.treeName,
  }, event.clientX, event.clientY);
});
const dialogFocusTriggers = new WeakMap();
if (typeof HTMLDialogElement !== 'undefined') {
  const originalShowModal = HTMLDialogElement.prototype.showModal;
  HTMLDialogElement.prototype.showModal = function (...args) {
    if (document.activeElement && document.activeElement !== document.body && !this.contains(document.activeElement)) {
      dialogFocusTriggers.set(this, document.activeElement);
    }
    return originalShowModal.apply(this, args);
  };
}
for (const dialogElement of document.querySelectorAll('dialog')) {
  dialogElement.addEventListener('close', () => {
    const trigger = dialogFocusTriggers.get(dialogElement);
    dialogFocusTriggers.delete(dialogElement);
    if (trigger?.isConnected && !trigger.hidden && typeof trigger.focus === 'function') {
      try { trigger.focus({ preventScroll: true }); } catch {}
    }
  });
}
find('#rich-editor')?.addEventListener('pointerdown', event => {
  activePane = 'rich';
  if (find('#table-tools')?.dataset.moreOpen === 'true') {
    setTableMoreMenuOpen(false);
  }
  if (!event.target?.closest?.('.inklet-table')) {
    pinnedTableContext = null;
    requestAnimationFrame(syncTableToolsState);
  }
});
find('#rich-editor')?.addEventListener('pointerup', event => {
  if (event.target?.closest?.('.table-view-sort-clone, .table-view-sort-head')) return;
  if (event.target?.closest?.('.inklet-table') || !find('#table-tools').hidden) {
    requestAnimationFrame(syncTableToolsState);
  }
});
  window.addEventListener('mouseup', () => {
    if (!find('#table-tools').hidden) requestAnimationFrame(syncTableToolsState);
  });
find('#image-tools').addEventListener('pointerenter', () => clearTimeout(imageToolsHideTimer));
find('#image-tools').addEventListener('pointerleave', event => {
  if (activeImageTarget?.dom && event.relatedTarget === activeImageTarget.dom) return;
  scheduleHideImageTools(activeImageTarget?.dom, event);
});
find('#link-tools').addEventListener('pointerenter', () => clearTimeout(linkToolsHideTimer));
find('#link-tools').addEventListener('pointerleave', event => {
  if (linkToolsEditing) return;
  if (activeLinkTarget?.dom && event.relatedTarget === activeLinkTarget.dom) return;
  scheduleHideLinkTools(activeLinkTarget?.dom, event);
});
find('#link-tools-editor').addEventListener('submit', event => {
  event.preventDefault();
  const span = activeLinkTarget?.getSpan?.() || activeLinkTarget?.cachedSpan || richEditor.findActiveLinkContext();
  const nextText = find('#link-edit-text')?.value ?? '';
  const nextHref = (find('#link-edit-href')?.value ?? '').trim();
  if (!nextHref) {
    toast('链接地址不能为空', true);
    find('#link-edit-href')?.focus();
    return;
  }
  if (!span) {
    hideLinkTools();
    return;
  }
  const updated = richEditor.updateLinkAtRange(span.from, span.to, { text: nextText, href: nextHref, title: span.title });
  hideLinkTools();
  richEditor.focus();
  if (updated) {
    toast('已更新链接（可 Ctrl+Z 撤销）');
  }
});
find('#link-tools-editor').addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    linkToolsEditing = false;
    syncLinkToolsState();
    richEditor.focus();
  }
});
find('#table-affix-editor')?.addEventListener('click', event => {
  const presetBtn = event.target.closest('[data-table-affix-preset]');
  if (!presetBtn) return;
  event.preventDefault();
  event.stopPropagation();
  const raw = presetBtn.dataset.tableAffixPreset || '';
  let pre = '';
  let suf = '';
  if (raw.includes('|')) {
    const idx = raw.indexOf('|');
    pre = raw.slice(0, idx);
    suf = raw.slice(idx + 1);
  } else {
    suf = raw;
  }
  const preInput = find('#table-affix-prefix');
  const sufInput = find('#table-affix-suffix');
  if (preInput) preInput.value = pre;
  if (sufInput) sufInput.value = suf;
  runTableColumnAffix(pre, suf);
});
find('#table-affix-editor')?.addEventListener('submit', event => {
  event.preventDefault();
  const pre = find('#table-affix-prefix')?.value ?? '';
  const suf = find('#table-affix-suffix')?.value ?? '';
  runTableColumnAffix(pre, suf);
});
find('#table-affix-editor')?.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    setTableAffixEditorOpen(false);
    richEditor.focus();
  }
});
find('#rich-editor').addEventListener('scroll', () => {
  if (activeImageTarget && !find('#image-tools').hidden) syncImageToolsState();
  if (activeLinkTarget && !find('#link-tools').hidden) syncLinkToolsState();
  if (!find('#table-tools').hidden) syncTableToolsState();
  find('#footnote-popover').hidden = true;
}, { passive: true });
let footnoteHideTimer = null;
let activePopoverFootnoteId = '';
let activePopoverFootnoteOcc = 0;
let activePopoverEquationTag = '';
const lastFootnoteRefReturnOcc = new Map();

function jumpToEquationByTag(tag) {
  const cleanTag = String(tag || '').trim();
  if (!cleanTag) return false;
  const eq = richEditor.getEquationDefinition(cleanTag);
  if (!eq) return false;
  const range = richEditor.parsed?.ranges?.find(r => r.position === eq.position);
  if (range) {
    reveal(range.from);
  } else {
    recordJumpCheckpoint();
  }
  richEditor.flashEquationByTag(cleanTag);
  return true;
}

function jumpToFootnoteDefinition(id, fromOcc = 0) {
  const defBadge = find(`#rich-editor [data-footnote-backref="${CSS.escape(id)}"]`);
  const defEl = find(`#rich-editor [data-footnote-def="${CSS.escape(id)}"]`) || defBadge;
  if (!defEl) return false;
  lastFootnoteRefReturnOcc.set(String(id), Number(fromOcc) || 0);
  recordJumpCheckpoint();
  defEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
  if (defBadge) {
    defBadge.dataset.footnoteFlash = 'true';
    setTimeout(() => { delete defBadge.dataset.footnoteFlash; }, 1200);
  }
  return true;
}

function appendMissingFootnoteDefinition(id, fromOcc = 0) {
  const cleanId = String(id || '').trim();
  if (!cleanId) return false;
  if (richEditor.getFootnoteDefinition(cleanId)) {
    return jumpToFootnoteDefinition(cleanId, fromOcc);
  }
  lastFootnoteRefReturnOcc.set(cleanId, Number(fromOcc) || 0);
  recordJumpCheckpoint();
  const src = documentSession.source;
  const sep = src.endsWith('\n\n') || src.length === 0 ? '' : src.endsWith('\n') ? '\n' : '\n\n';
  const snippet = `${sep}[^${cleanId}]: `;
  const insertAt = src.length;
  changeDocument({ from: insertAt, to: insertAt, insert: snippet }, 'command');
  const cursorTarget = insertAt + snippet.length;
  selection = { from: cursorTarget, to: cursorTarget };
  richEditor.flush();
  if (activePane === 'source') {
    sourceEditor.reveal(cursorTarget);
    sourceEditor.focus();
  } else {
    richEditor.reveal(cursorTarget);
    richEditor.focus();
    const defEl = find(`#rich-editor [data-footnote-def="${CSS.escape(cleanId)}"]`);
    defEl?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
  toast(`已在文末补建脚注 [^${cleanId}] 定义`);
  return true;
}

function positionReferencePopover(pop, targetEl) {
  const rect = targetEl.getBoundingClientRect();
  const popWidth = Math.min(360, window.innerWidth - 24);
  const left = Math.min(window.innerWidth - popWidth - 12, Math.max(12, rect.left - 12));
  const top = rect.bottom + 8 + (pop.offsetHeight || 80) < window.innerHeight - 12
    ? rect.bottom + 6
    : Math.max(12, rect.top - (pop.offsetHeight || 80) - 6);
  pop.style.left = `${Math.round(left)}px`;
  pop.style.top = `${Math.round(top)}px`;
}
find('#footnote-popover').addEventListener('pointerenter', () => {
  clearTimeout(footnoteHideTimer);
});
find('#footnote-popover').addEventListener('pointerleave', event => {
  const rel = event.relatedTarget;
  if (rel && rel.closest?.('[data-footnote-ref], [data-equation-reference]')) return;
  clearTimeout(footnoteHideTimer);
  footnoteHideTimer = setTimeout(() => {
    find('#footnote-popover').hidden = true;
  }, 150);
});
find('#rich-editor').addEventListener('mouseover', event => {
  const eqBadge = event.target.closest('[data-equation-reference]');
  if (eqBadge) {
    const tag = eqBadge.dataset.equationReference;
    const eq = richEditor.getEquationDefinition(tag);
    if (!eq) return;
    clearTimeout(footnoteHideTimer);
    activePopoverFootnoteId = '';
    activePopoverEquationTag = tag;
    const pop = find('#footnote-popover');
    const actionsEl = find('#footnote-popover-actions');
    delete pop.dataset.brokenAnchor;
    pop.dataset.interactive = 'true';
    pop.setAttribute('aria-label', '公式引用预览');
    find('#footnote-popover-badge').textContent = `式 (${eq.tag})`;
    find('#footnote-popover-hint').textContent = '点击定位至编号公式';
    find('#footnote-popover-title').hidden = true;
    find('#footnote-popover-body').textContent = eq.cleanTex || eq.tex;
    actionsEl.replaceChildren();
    const jumpBtn = document.createElement('button');
    jumpBtn.type = 'button';
    jumpBtn.className = 'footnote-popover-btn primary';
    jumpBtn.dataset.equationAction = 'jump-eq';
    jumpBtn.textContent = '定位至公式 ↵';
    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'footnote-popover-btn';
    copyBtn.dataset.equationAction = 'copy-eq-latex';
    copyBtn.textContent = '复制 LaTeX';
    actionsEl.append(jumpBtn, copyBtn);
    actionsEl.hidden = false;
    pop.hidden = false;
    positionReferencePopover(pop, eqBadge);
    return;
  }
  const refBadge = event.target.closest('[data-footnote-ref]');
  if (refBadge) {
    clearTimeout(footnoteHideTimer);
    activePopoverEquationTag = '';
    const id = refBadge.dataset.footnoteRef;
    const occ = Number(refBadge.dataset.footnoteOcc) || 0;
    activePopoverFootnoteId = id;
    activePopoverFootnoteOcc = occ;
    const def = richEditor.getFootnoteDefinition(id);
    const citeCount = richEditor.getFootnoteCitationCount(id);
    const pop = find('#footnote-popover');
    const actionsEl = find('#footnote-popover-actions');
    if (def) delete pop.dataset.brokenAnchor;
    else pop.dataset.brokenAnchor = 'true';
    pop.dataset.interactive = 'true';
    pop.setAttribute('aria-label', '脚注预览');
    find('#footnote-popover-badge').textContent = `[${id}]`;
    find('#footnote-popover-hint').textContent = def
      ? (citeCount > 1 ? `共 ${citeCount} 处引用 · 第 ${occ + 1} 处` : '点击定位至文末脚注')
      : '尚未定义该脚注段落';
    find('#footnote-popover-title').hidden = true;
    find('#footnote-popover-body').textContent = def
      ? (def.contentText || '（空白注文，点击定位填写）')
      : `未找到脚注 [^${id}] 的定义段落，可一键在文末创建。`;
    actionsEl.replaceChildren();
    if (def) {
      const jumpBtn = document.createElement('button');
      jumpBtn.type = 'button';
      jumpBtn.className = 'footnote-popover-btn primary';
      jumpBtn.dataset.footnoteAction = 'jump-def';
      jumpBtn.textContent = '定位至脚注 ↵';
      actionsEl.append(jumpBtn);
      if (def.contentText) {
        const copyBtn = document.createElement('button');
        copyBtn.type = 'button';
        copyBtn.className = 'footnote-popover-btn';
        copyBtn.dataset.footnoteAction = 'copy-def';
        copyBtn.textContent = '复制注文';
        actionsEl.append(copyBtn);
      }
      const renumBtn = document.createElement('button');
      renumBtn.type = 'button';
      renumBtn.className = 'footnote-popover-btn';
      renumBtn.dataset.footnoteAction = 'renumber-fn';
      renumBtn.title = '按正文出现顺序一键重排全文数字脚注编号 ([^1], [^2]…，可 Ctrl+Z 撤销)';
      renumBtn.textContent = '顺序重排';
      actionsEl.append(renumBtn);
    } else {
      const createBtn = document.createElement('button');
      createBtn.type = 'button';
      createBtn.className = 'footnote-popover-btn primary';
      createBtn.dataset.footnoteAction = 'create-def';
      createBtn.textContent = `文末补全 [^${id}] 定义 +`;
      actionsEl.append(createBtn);
    }
    actionsEl.hidden = false;
    pop.hidden = false;
    positionReferencePopover(pop, refBadge);
    return;
  }
  const anchorLink = event.target.closest('a[href^="#"]:not([data-heading-index])');
  if (anchorLink && !anchorLink.closest('.document-toc')) {
    const preview = richEditor.getFragmentPreview(anchorLink.getAttribute('href'));
    if (!preview) return;
    clearTimeout(footnoteHideTimer);
    activePopoverFootnoteId = '';
    const pop = find('#footnote-popover');
    delete pop.dataset.interactive;
    pop.setAttribute('aria-label', '页内锚点预览');
    if (preview.found) delete pop.dataset.brokenAnchor;
    else pop.dataset.brokenAnchor = 'true';
    find('#footnote-popover-badge').textContent = preview.badge;
    find('#footnote-popover-hint').textContent = preview.found ? '点击跳转至该章节' : '页内锚点未命中';
    const titleEl = find('#footnote-popover-title');
    if (preview.title && preview.title !== preview.excerpt) {
      titleEl.textContent = preview.title;
      titleEl.hidden = false;
    } else {
      titleEl.textContent = '';
      titleEl.hidden = true;
    }
    find('#footnote-popover-body').textContent = preview.excerpt;
    const actionsEl = find('#footnote-popover-actions');
    actionsEl.replaceChildren();
    actionsEl.hidden = true;
    pop.hidden = false;
    positionReferencePopover(pop, anchorLink);
    return;
  }
  const hlSpan = event.target.closest('.reading-highlight[data-highlight-from][data-highlight-to]');
  if (hlSpan) {
    syncLinkedHighlightHover(hlSpan, 'rich');
    const noteText = hlSpan.getAttribute('data-highlight-note');
    if (noteText && noteText.trim()) {
      clearTimeout(footnoteHideTimer);
      activePopoverFootnoteId = '';
      const pop = find('#footnote-popover');
      delete pop.dataset.brokenAnchor;
      pop.dataset.interactive = 'true';
      pop.setAttribute('aria-label', '高亮批注预览');
      const colorKey = hlSpan.getAttribute('data-highlight-color') || 'yellow';
      find('#footnote-popover-badge').textContent = `${swatchNames[colorKey] || '高亮'}批注`;
      find('#footnote-popover-hint').textContent = '审阅批注';
      find('#footnote-popover-title').hidden = true;
      find('#footnote-popover-body').textContent = noteText.trim();
      const actionsEl = find('#footnote-popover-actions');
      actionsEl.replaceChildren();
      const fromNum = Number(hlSpan.getAttribute('data-highlight-from'));
      const toNum = Number(hlSpan.getAttribute('data-highlight-to'));
      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'footnote-popover-btn primary';
      editBtn.textContent = '定位并编辑批注';
      editBtn.addEventListener('click', () => {
        pop.hidden = true;
        reveal(fromNum, toNum);
        selection = { from: fromNum, to: toNum };
        updateSelectionToolsState();
        const toolbar = find('#selection-tools');
        const noteForm = find('#selection-note-editor');
        const noteInput = find('#selection-note-input');
        if (toolbar && noteForm && noteInput) {
          toolbar.hidden = false;
          noteForm.hidden = false;
          noteForm.dataset.markFrom = String(fromNum);
          noteForm.dataset.markTo = String(toNum);
          noteInput.value = noteText;
          requestAnimationFrame(() => noteInput.focus());
        }
      });
      actionsEl.append(editBtn);
      actionsEl.hidden = false;
      pop.hidden = false;
      positionReferencePopover(pop, hlSpan);
    }
  }
});

function clearLinkedHighlightHover() {
  for (const el of document.querySelectorAll('.reading-highlight-linked-hover')) {
    el.classList.remove('reading-highlight-linked-hover');
  }
}

function syncLinkedHighlightHover(targetEl, originPane) {
  clearLinkedHighlightHover();
  if (!targetEl) return;
  const from = targetEl.getAttribute('data-highlight-from');
  const to = targetEl.getAttribute('data-highlight-to');
  if (from === null || to === null) return;
  const peerSelector = originPane === 'rich'
    ? `#source-editor .reading-highlight[data-highlight-from="${from}"][data-highlight-to="${to}"]`
    : `#rich-editor .reading-highlight[data-highlight-from="${from}"][data-highlight-to="${to}"]`;
  const selfSelector = originPane === 'rich'
    ? `#rich-editor .reading-highlight[data-highlight-from="${from}"][data-highlight-to="${to}"]`
    : `#source-editor .reading-highlight[data-highlight-from="${from}"][data-highlight-to="${to}"]`;
  for (const el of document.querySelectorAll(peerSelector)) {
    el.classList.add('reading-highlight-linked-hover');
  }
  for (const el of document.querySelectorAll(selfSelector)) {
    el.classList.add('reading-highlight-linked-hover');
  }
}

find('#source-editor').addEventListener('mouseover', event => {
  const hlEl = event.target.closest('.reading-highlight[data-highlight-from][data-highlight-to]');
  if (hlEl) {
    syncLinkedHighlightHover(hlEl, 'source');
  }
});

find('#source-editor').addEventListener('mouseout', event => {
  const hlEl = event.target.closest('.reading-highlight[data-highlight-from][data-highlight-to]');
  if (!hlEl) return;
  const rel = event.relatedTarget;
  if (rel && hlEl.contains(rel)) return;
  clearLinkedHighlightHover();
});

find('#rich-editor').addEventListener('mouseout', event => {
  const hlOut = event.target.closest('.reading-highlight[data-highlight-from][data-highlight-to]');
  if (hlOut) {
    const rel = event.relatedTarget;
    if (!rel || !hlOut.contains(rel)) {
      clearLinkedHighlightHover();
    }
  }
  const hovered = event.target.closest('[data-footnote-ref], [data-equation-reference], a[href^="#"]:not([data-heading-index]), .reading-highlight[data-highlight-note]');
  if (!hovered) return;
  const rel = event.relatedTarget;
  if (rel && (hovered.contains(rel) || rel.closest?.('#footnote-popover'))) return;
  clearTimeout(footnoteHideTimer);
  footnoteHideTimer = setTimeout(() => {
    find('#footnote-popover').hidden = true;
  }, 160);
});
document.addEventListener('click', event => {
  if (!event.target.closest('.toolbar-dropdown-group')) closeToolbarMenus();
  if (!event.target.closest('#folder-context-menu, [data-folder-tree-menu]')) closeFolderContextMenu();
  if (!event.target.closest('#word-stats-popover, #word-count')) closeWordStatsPopover();
  if (!event.target.closest('#highlight-index-popover, #highlight-index-trigger')) closeHighlightIndexPopover();
  if (!event.target.closest('#table-more-menu, #table-more-trigger')) setTableMoreMenuOpen(false);

  const paletteItemBtn = event.target.closest('[data-palette-index]');
  if (paletteItemBtn) {
    event.preventDefault();
    executeCommandPaletteItem(Number(paletteItemBtn.dataset.paletteIndex));
    return;
  }

  const folderMenuAction = event.target.closest('[data-folder-menu]');
  if (folderMenuAction && folderContextMenuTarget) {
    event.preventDefault();
    const act = folderMenuAction.dataset.folderMenu;
    const target = { ...folderContextMenuTarget };
    closeFolderContextMenu();
    if (act === 'open' && target.kind === 'file') {
      openFileFromFolderTree(target.path).catch(showError);
    } else if (act === 'new-file') {
      const parentDir = target.kind === 'directory' ? target.path : target.path.replace(/[\\/][^\\/]+$/, '');
      promptCreateFolderEntry(parentDir, 'file');
    } else if (act === 'new-dir') {
      const parentDir = target.kind === 'directory' ? target.path : target.path.replace(/[\\/][^\\/]+$/, '');
      promptCreateFolderEntry(parentDir, 'directory');
    } else if (act === 'rename') {
      promptRenameFolderEntry(target);
    } else if (act === 'delete') {
      promptDeleteFolderEntry(target);
    } else if (act === 'reveal') {
      call('revealInExplorer', { path: target.path }).catch(showError);
    }
    return;
  }

  const folderMoreBtn = event.target.closest('[data-folder-tree-menu]');
  if (folderMoreBtn) {
    event.preventDefault();
    const row = folderMoreBtn.closest('.folder-tree-row');
    if (row) {
      const rect = folderMoreBtn.getBoundingClientRect();
      openFolderContextMenuAt({
        path: row.dataset.treePath,
        kind: row.dataset.treeKind,
        name: row.dataset.treeName,
      }, rect.left, rect.bottom + 4);
    }
    return;
  }

  const folderDirBtn = event.target.closest('[data-folder-tree-dir]');
  if (folderDirBtn) {
    event.preventDefault();
    toggleMountedSubfolder(folderDirBtn.dataset.folderTreeDir).catch(showError);
    return;
  }

  const folderFileBtn = event.target.closest('[data-folder-tree-file]');
  if (folderFileBtn) {
    event.preventDefault();
    openFileFromFolderTree(folderFileBtn.dataset.folderTreeFile).catch(showError);
    return;
  }
  const outlineDepthBtn = event.target.closest('[data-outline-depth]');
  if (outlineDepthBtn) {
    event.preventDefault();
    applyOutlineDepthRule(Number(outlineDepthBtn.dataset.outlineDepth), true);
    return;
  }
  const eqPopoverAction = event.target.closest('[data-equation-action]');
  if (eqPopoverAction) {
    event.preventDefault();
    const act = eqPopoverAction.dataset.equationAction;
    const tag = activePopoverEquationTag;
    find('#footnote-popover').hidden = true;
    if (!tag) return;
    if (act === 'jump-eq') {
      jumpToEquationByTag(tag);
    } else if (act === 'copy-eq-latex') {
      const eq = richEditor.getEquationDefinition(tag);
      if (eq?.tex) {
        window.__lastCopiedLatex = eq.tex;
        try { navigator.clipboard?.writeText?.(eq.tex).catch(() => {}); } catch {}
        toast(`已复制公式 (${tag}) LaTeX 源码`);
      }
    }
    return;
  }
  const fnPopoverAction = event.target.closest('[data-footnote-action]');
  if (fnPopoverAction) {
    event.preventDefault();
    const act = fnPopoverAction.dataset.footnoteAction;
    const id = activePopoverFootnoteId;
    const occ = activePopoverFootnoteOcc;
    find('#footnote-popover').hidden = true;
    if (!id) return;
    if (act === 'jump-def') {
      jumpToFootnoteDefinition(id, occ);
    } else if (act === 'copy-def') {
      const def = richEditor.getFootnoteDefinition(id);
      if (def?.contentText) {
        window.__lastCopiedFootnote = def.contentText;
        try { navigator.clipboard?.writeText?.(def.contentText).catch(() => {}); } catch {}
        toast(`已复制脚注 [${id}] 注文内容`);
      }
    } else if (act === 'create-def') {
      appendMissingFootnoteDefinition(id, occ);
    } else if (act === 'renumber-fn') {
      action('footnote-renumber').catch(showError);
    }
    return;
  }
  const fnRefBadge = event.target.closest('[data-footnote-ref]');
  if (fnRefBadge) {
    event.preventDefault();
    const id = fnRefBadge.dataset.footnoteRef;
    const occ = Number(fnRefBadge.dataset.footnoteOcc) || 0;
    find('#footnote-popover').hidden = true;
    if (!jumpToFootnoteDefinition(id, occ)) {
      appendMissingFootnoteDefinition(id, occ);
    }
    return;
  }
  const fnBackBadge = event.target.closest('[data-footnote-backref]');
  if (fnBackBadge) {
    event.preventDefault();
    const id = fnBackBadge.dataset.footnoteBackref;
    const refList = [...document.querySelectorAll(`#rich-editor [data-footnote-ref="${CSS.escape(id)}"]`)];
    if (refList.length > 0) {
      let targetIdx = lastFootnoteRefReturnOcc.has(id) ? lastFootnoteRefReturnOcc.get(id) : 0;
      if (targetIdx < 0 || targetIdx >= refList.length) targetIdx = 0;
      const refEl = refList[targetIdx];
      lastFootnoteRefReturnOcc.set(id, (targetIdx + 1) % refList.length);
      recordJumpCheckpoint();
      refEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      refEl.dataset.footnoteFlash = 'true';
      setTimeout(() => { delete refEl.dataset.footnoteFlash; }, 1200);
      if (refList.length > 1) {
        toast(`已返回脚注 [${id}] 第 ${targetIdx + 1}/${refList.length} 处引用`);
      }
    }
    return;
  }
  const imageWidthBtn = event.target.closest('[data-image-width-action]');
  if (imageWidthBtn && activeImageTarget) {
    event.preventDefault();
    const pos = activeImageTarget.getPos?.();
    if (richEditor.updateImageLayout(pos, { width: Number(imageWidthBtn.dataset.imageWidthAction) })) {
      syncImageToolsState();
    }
    return;
  }
  const imageAlignBtn = event.target.closest('[data-image-align-action]');
  if (imageAlignBtn && activeImageTarget) {
    event.preventDefault();
    const pos = activeImageTarget.getPos?.();
    if (richEditor.updateImageLayout(pos, { align: imageAlignBtn.dataset.imageAlignAction })) {
      syncImageToolsState();
    }
    return;
  }
  const imageActionBtn = event.target.closest('[data-image-action]');
  if (imageActionBtn && activeImageTarget) {
    event.preventDefault();
    const attrs = activeImageTarget.getAttrs?.() || {};
    const act = imageActionBtn.dataset.imageAction;
    if (act === 'rebind-file') {
      const targetPos = activeImageTarget.getPos?.();
      call('rebindImage', { currentSrc: attrs.src || '' })
        .then(res => {
          if (!res?.path) return;
          if (richEditor.updateImageSource(targetPos, res.path)) {
            window.__lastReboundImage = res;
            syncImageToolsState();
            toast(`图片路径已更新为 ${res.path}`);
          }
        })
        .catch(err => toast(err?.message || '重新绑定图片失败', true));
    } else if (act === 'zoom' && attrs.src) {
      openImagePreview(attrs.src, attrs.alt || '图片').catch(showError);
    } else if (act === 'open-window' && attrs.src) {
      openStandaloneImageWindow(attrs.src, attrs.alt || '图片').catch(showError);
    } else if (act === 'svg-source' && attrs.src) {
      openImageSource(attrs.src, attrs.alt || '图片').catch(showError);
    } else if (act === 'copy-bitmap' && attrs.src) {
      const domImg = activeImageTarget.dom?.querySelector?.('img') || (activeImageTarget.dom?.tagName === 'IMG' ? activeImageTarget.dom : null);
      copyImageBitmapToClipboard(attrs.src, domImg)
        .then(() => toast('已复制图片到剪贴板'))
        .catch(err => toast(err?.message || '复制图片失败', true));
    } else if (act === 'reveal-file' && attrs.src) {
      call('revealInExplorer', { imageRef: attrs.src })
        .then(res => {
          window.__lastRevealedImage = res;
          toast('已在资源管理器中定位该图片');
        })
        .catch(err => toast(err?.message || '无法定位图片文件', true));
    } else if (act === 'copy' && attrs.src) {
      const mode = event.shiftKey ? 'html' : 'markdown';
      const formatted = formatImageAsMarkdownOrHtml(attrs, mode);
      window.__lastCopiedImageSnippet = formatted;
      navigator.clipboard?.writeText(formatted).catch(() => {});
      toast(mode === 'html' ? '已复制图片 HTML <img> 标签' : '已复制图片 Markdown');
    } else if (act === 'copy-html' && attrs.src) {
      const formatted = formatImageAsMarkdownOrHtml(attrs, 'html');
      window.__lastCopiedImageSnippet = formatted;
      navigator.clipboard?.writeText(formatted).catch(() => {});
      toast('已复制图片 HTML <img> 标签');
    } else if (act === 'cut' && attrs.src) {
      cutActiveImage(activeImageTarget).catch(showError);
    }
    return;
  }
  const linkActionBtn = event.target.closest('[data-link-action]');
  if (linkActionBtn && activeLinkTarget) {
    event.preventDefault();
    const act = linkActionBtn.dataset.linkAction;
    const span = activeLinkTarget.getSpan?.() || activeLinkTarget.cachedSpan || richEditor.findActiveLinkContext();
    const rawHref = span?.href || activeLinkTarget.dom?.getAttribute?.('href') || '';
    if (act === 'open' && rawHref) {
      hideLinkTools();
      if (rawHref.startsWith('#')) {
        richEditor.navigateFragment(rawHref);
      } else if (/^https?:\/\/[^\s<>]+$/i.test(rawHref)) {
        call('external', { url: rawHref }).catch(showError);
      } else {
        toast(`链接目标：${rawHref}`);
      }
    } else if (act === 'copy' && rawHref) {
      window.__lastCopiedLinkUrl = rawHref;
      try { navigator.clipboard?.writeText?.(rawHref).catch(() => {}); } catch {}
      toast('已复制链接地址');
    } else if (act === 'edit') {
      enterLinkInlineEdit(span);
    } else if (act === 'cancel-edit') {
      linkToolsEditing = false;
      syncLinkToolsState();
      richEditor.focus();
    } else if (act === 'unlink' && span) {
      const removed = richEditor.removeLinkMarkAtRange(span.from, span.to);
      hideLinkTools();
      if (removed) {
        toast('已移除超链接并保留文字（可 Ctrl+Z 撤销）');
      }
    }
    return;
  }
  const slashBtn = event.target.closest('[data-slash-command]');
  if (slashBtn) {
    event.preventDefault();
    executeSlashCommand(slashBtn.dataset.slashCommand);
    return;
  }
  if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
    const inlineCodeEl = event.target.closest?.('#rich-editor .ProseMirror code');
    if (inlineCodeEl && !inlineCodeEl.closest('pre, .code-block-shell')) {
      const codeText = inlineCodeEl.textContent || '';
      if (codeText) {
        event.preventDefault();
        event.stopPropagation();
        window.__lastCopiedInlineCode = codeText;
        try { navigator.clipboard?.writeText?.(codeText).catch(() => {}); } catch {}
        inlineCodeEl.classList.add('inline-code-copied');
        setTimeout(() => { inlineCodeEl.classList.remove('inline-code-copied'); }, 900);
        toast('已复制行内代码');
        return;
      }
    }
  }
  if (!event.target.closest('#slash-menu')) closeSlashMenu();
  const nudgeBtn = event.target.closest('[data-highlight-nudge]');
  if (nudgeBtn) {
    event.preventDefault();
    const [edge, deltaStr] = String(nudgeBtn.dataset.highlightNudge || '').split(':');
    const delta = Number(deltaStr);
    if ((edge === 'start' || edge === 'end') && Number.isFinite(delta)) {
      nudgeActiveHighlightBoundary(edge, delta);
    }
    return;
  }
  const selectionActionBtn = event.target.closest('[data-selection-action]');
  if (selectionActionBtn) {
    event.preventDefault();
    const selAct = selectionActionBtn.dataset.selectionAction;
    if (selAct === 'copy') {
      const text = (activePane === 'rich' && richEditor.selectedPlainText) || documentSession.source.slice(selection.from, selection.to);
      if (text) {
        navigator.clipboard?.writeText(text).catch(() => {});
        toast('已复制选中文字');
      }
      find('#selection-tools').hidden = true;
    } else if (selAct === 'copy-rich') {
      const rawMd = documentSession.source.slice(Math.min(selection.from, selection.to), Math.max(selection.from, selection.to)) || (activePane === 'rich' && richEditor.selectedPlainText) || '';
      find('#selection-tools').hidden = true;
      copyMarkdownAsRichText(rawMd).catch(showError);
    } else if (selAct === 'share-card') {
      const rawMd = documentSession.source.slice(Math.min(selection.from, selection.to), Math.max(selection.from, selection.to)) || (activePane === 'rich' && richEditor.selectedPlainText) || '';
      find('#selection-tools').hidden = true;
      openShareCardDialog(rawMd).catch(showError);
    } else if (selAct === 'link') {
      find('#selection-tools').hidden = true;
      action('link').catch(showError);
    } else if (selAct === 'highlight-note') {
      let activeMark = getActiveSelectionHighlightMark();
      if (!activeMark && selection.from < selection.to) {
        paint('yellow', true);
        activeMark = getActiveSelectionHighlightMark();
      }
      const noteForm = find('#selection-note-editor');
      const noteInput = find('#selection-note-input');
      if (noteForm && noteInput && activeMark) {
        noteForm.hidden = !noteForm.hidden;
        if (!noteForm.hidden) {
          noteForm.dataset.markFrom = String(activeMark.from);
          noteForm.dataset.markTo = String(activeMark.to);
          noteInput.value = activeMark.note || '';
          requestAnimationFrame(() => {
            noteInput.focus();
            noteInput.select();
          });
        }
      }
    } else if (selAct === 'cancel-note') {
      const noteForm = find('#selection-note-editor');
      if (noteForm) noteForm.hidden = true;
    } else {
      format(selAct);
    }
    return;
  }
  if (performance.now() < suppressWorkspaceClickUntil && event.target.closest('[data-document-open]')) { event.preventDefault(); return; }
  const frontMatterToggle = event.target.closest('[data-front-matter-toggle]');
  if (frontMatterToggle) {
    event.preventDefault();
    event.stopPropagation();
    const table = frontMatterToggle.closest('table[data-front-matter]');
    if (table) {
      const nextCollapsed = table.dataset.collapsed !== 'true';
      table.dataset.collapsed = String(nextCollapsed);
      frontMatterToggle.setAttribute('aria-expanded', String(!nextCollapsed));
      frontMatterToggle.textContent = nextCollapsed ? '展开属性' : '收起属性';
    }
    return;
  }
  const fontPresetBtn = event.target.closest('[data-font-preset]');
  if (fontPresetBtn) {
    const preset = fontPresets[fontPresetBtn.dataset.fontPreset];
    if (preset) {
      settings.readingFont = preset.readingFont;
      settings.headingFont = preset.headingFont;
      settings.tableFont = preset.tableFont;
      settings.quoteFont = preset.quoteFont;
      settings.codeFont = preset.codeFont;
      applySettings();
    }
    return;
  }
  const interfaceTheme = event.target.closest('button[data-interface-theme]');
  if (interfaceTheme) { settings.interfaceTheme = interfaceTheme.dataset.interfaceTheme; applySettings(); }
  const recentTableBtn = event.target.closest('[data-table-recent-action]');
  if (recentTableBtn) {
    action(recentTableBtn.dataset.tableRecentAction, { shiftKey: Boolean(event.shiftKey), altKey: Boolean(event.altKey) }).catch(showError);
    return;
  }
  const actionButton = event.target.closest('[data-action]');
  if (actionButton) action(actionButton.dataset.action, { shiftKey: Boolean(event.shiftKey), altKey: Boolean(event.altKey) }).catch(showError);
  const color = event.target.closest('[data-color]');
  if (color) paint(color.dataset.color);
  const theme = event.target.closest('[data-theme]');
  if (theme) { settings[theme.dataset.themeSide] = theme.dataset.theme; applySettings(); }
  const historyTabBtn = event.target.closest('[data-history-tab]');
  if (historyTabBtn) {
    event.preventDefault();
    switchHistoryTab(historyTabBtn.dataset.historyTab).catch(showError);
    return;
  }
  const tab = event.target.closest('[data-tab]');
  if (tab) {
    setNavigationTab(tab.dataset.tab);
  }
  const workspaceHit = event.target.closest('[data-workspace-hit-doc]');
  if (workspaceHit) {
    const docId = workspaceHit.dataset.workspaceHitDoc;
    const hitFrom = Number(workspaceHit.dataset.workspaceHitFrom);
    const hitTo = Number(workspaceHit.dataset.workspaceHitTo);
    (async () => {
      if (docId !== recoveryDocumentId) {
        const switched = await switchDocument(docId);
        if (!switched) return;
      }
      if (Number.isInteger(hitFrom) && Number.isInteger(hitTo) && hitTo > hitFrom) {
        reveal(hitFrom, hitTo);
      }
    })().catch(showError);
    return;
  }
  const openFile = event.target.closest('[data-document-open], [data-tab-open]');
  if (openFile) switchDocument(openFile.dataset.documentOpen || openFile.dataset.tabOpen).catch(showError);
  const closeFile = event.target.closest('[data-document-close], [data-tab-close]');
  if (closeFile) closeDocuments([closeFile.dataset.documentClose || closeFile.dataset.tabClose]).catch(showError);
  const folderToggle = event.target.closest('[data-folder-toggle]');
  if (folderToggle) {
    const dir = folderToggle.dataset.folderToggle;
    if (collapsedWorkspaceFolders.has(dir)) collapsedWorkspaceFolders.delete(dir);
    else collapsedWorkspaceFolders.add(dir);
    workspaceListSignature = '';
    renderWorkspace();
    return;
  }
  const mindmapNode = event.target.closest('[data-mindmap-heading-index]');
  if (mindmapNode) {
    const idx = Number(mindmapNode.dataset.mindmapHeadingIndex);
    find('#mindmap-dialog').close();
    const headings = outlineOf(richEditor.parsed);
    if (Number.isFinite(idx) && idx >= 0 && idx < headings.length) {
      richEditor.navigateHeading(headingIntent(headings, idx));
    }
    return;
  }
  const mindmapZoomBtn = event.target.closest('[data-mindmap-zoom]');
  if (mindmapZoomBtn) {
    const dir = mindmapZoomBtn.dataset.mindmapZoom;
    mindmapZoom = dir === 'reset' ? 1 : Math.max(0.4, Math.min(2.4, Number((mindmapZoom + (dir === 'in' ? 0.2 : -0.2)).toFixed(2))));
    applyMindmapZoom();
    return;
  }
  const cardThemeBtn = event.target.closest('[data-card-theme-option]');
  if (cardThemeBtn) {
    shareCardTheme = cardThemeBtn.dataset.cardThemeOption;
    renderShareCardPreview().catch(showError);
    return;
  }
});
find('#image-input').addEventListener('change', async event => { try { await importImages([...event.target.files]); } catch (error) { showError(error); } event.target.value = ''; });
find('#diagram-dialog').addEventListener('close', () => { diagramRequest++; diagramEdit = null; diagramSize = null; galleryImages = []; galleryIndex = -1; updateDiagramGalleryControls(''); find('#diagram-stage').replaceChildren(); });
new ResizeObserver(() => requestAnimationFrame(resizeDiagramPreview)).observe(find('#diagram-viewport'));
find('#diagram-viewport').addEventListener('wheel', event => {
  if (!diagramSize) return;
  event.preventDefault(); event.stopPropagation();
  diagramZoom = Math.max(.25, Math.min(4, diagramZoom * Math.exp(-Math.max(-240, Math.min(240, event.deltaY)) * .002)));
  resizeDiagramPreview();
}, { passive: false });
let diagramDrag = null;
find('#diagram-viewport').addEventListener('pointerdown', event => {
  if (event.button !== 0 || !diagramSize) return;
  event.preventDefault();
  diagramDrag = { id: event.pointerId, x: event.clientX, y: event.clientY, left: event.currentTarget.scrollLeft, top: event.currentTarget.scrollTop };
  event.currentTarget.setPointerCapture(event.pointerId);
});
find('#diagram-viewport').addEventListener('pointermove', event => {
  if (!diagramDrag || event.pointerId !== diagramDrag.id) return;
  event.currentTarget.scrollLeft = diagramDrag.left + diagramDrag.x - event.clientX;
  event.currentTarget.scrollTop = diagramDrag.top + diagramDrag.y - event.clientY;
});
for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) find('#diagram-viewport').addEventListener(event, () => { diagramDrag = null; });
find('#edit-form').addEventListener('submit', event => { event.preventDefault(); dialogApply?.(); find('#edit-dialog').close(); });
find('#edit-dialog').addEventListener('close', () => { const submit = find('#edit-dialog [type="submit"]'); if (submit) submit.hidden = false; });
function syncExportDialogVisibility() {
  const format = find('#export-format')?.value || 'pdf';
  const pageOptionsEl = find('#export-page-options');
  const hfRow = find('#export-header-footer-row');
  if (pageOptionsEl) pageOptionsEl.hidden = format === 'html';
  if (hfRow) hfRow.hidden = format !== 'pdf';
}
function renderExportPreflightBanner() {
  const banner = find('#export-preflight-banner');
  if (!banner) return null;
  const report = inspectDocumentExportPreflight(documentSession.source, richEditor?.parsed);
  window.__lastExportPreflightReport = report;
  banner.dataset.status = report.ok ? 'ok' : 'warning';
  banner.hidden = false;
  banner.replaceChildren();
  const head = document.createElement('div');
  head.className = 'export-preflight-head';
  const badge = document.createElement('span');
  badge.className = 'export-preflight-badge';
  badge.textContent = report.ok ? '✓ 预检通过' : `⚠ ${report.issueCount} 项待留意`;
  const summary = document.createElement('span');
  summary.className = 'export-preflight-summary';
  summary.textContent = report.summary;
  head.append(badge, summary);
  banner.append(head);
  if (!report.ok && Array.isArray(report.issues) && report.issues.length > 0) {
    const list = document.createElement('div');
    list.className = 'export-preflight-issues';
    for (const issue of report.issues.slice(0, 4)) {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'export-preflight-issue-btn';
      item.textContent = `L${issue.line}: ${issue.label}`;
      item.title = '点击关闭弹窗并定位至该问题位置';
      item.addEventListener('click', () => {
        find('#export-dialog')?.close();
        reveal(issue.from, issue.to || issue.from);
      });
      list.append(item);
    }
    banner.append(list);
  }
  return report;
}
function resetExportConfirmation() {
  exportImageConfirmation = null;
  find('#export-status').textContent = '';
  find('#export-submit').textContent = '导出';
  syncExportDialogVisibility();
  renderExportPreflightBanner();
}
find('#selection-note-editor')?.addEventListener('submit', event => {
  event.preventDefault();
  const noteForm = find('#selection-note-editor');
  const noteInput = find('#selection-note-input');
  if (!noteForm || !noteInput) return;
  const from = Number(noteForm.dataset.markFrom ?? selection.from);
  const to = Number(noteForm.dataset.markTo ?? selection.to);
  saveHighlightNoteAt(from, to, noteInput.value);
  noteForm.hidden = true;
  find('#selection-tools').hidden = true;
});
find('#selection-note-input')?.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    const noteForm = find('#selection-note-editor');
    if (noteForm) noteForm.hidden = true;
  }
});
find('#export-dialog').addEventListener('close', () => { exportController?.abort(); resetExportConfirmation(); });
find('#export-format').addEventListener('change', resetExportConfirmation);
find('#export-page-size')?.addEventListener('change', event => { settings.exportPageSize = event.target.value; applySettings(); });
find('#export-orientation')?.addEventListener('change', event => { settings.exportOrientation = event.target.value; applySettings(); });
find('#export-margins')?.addEventListener('change', event => { settings.exportMargins = event.target.value; applySettings(); });
find('#export-header-footer')?.addEventListener('change', event => { settings.exportHeaderFooter = event.target.checked; applySettings(); });
find('#export-auto-toc')?.addEventListener('change', event => { settings.exportAutoToc = event.target.checked; applySettings(); });
find('#export-include-highlights')?.addEventListener('change', event => { settings.exportIncludeHighlights = event.target.checked; applySettings(); });
find('#export-include-highlight-summary')?.addEventListener('change', event => { settings.exportIncludeHighlightSummary = event.target.checked; applySettings(); });
find('#export-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (exportController) return;
  exportController = new AbortController();
  const controller = exportController;
  const format = find('#export-format').value;
  const includeHighlights = find('#export-include-highlights') ? find('#export-include-highlights').checked : settings.exportIncludeHighlights !== false;
  const includeHighlightSummary = find('#export-include-highlight-summary') ? find('#export-include-highlight-summary').checked : settings.exportIncludeHighlightSummary === true;
  const pageOptions = {
    pageSize: find('#export-page-size')?.value || settings.exportPageSize || 'A4',
    orientation: find('#export-orientation')?.value || settings.exportOrientation || 'portrait',
    margins: find('#export-margins')?.value || settings.exportMargins || 'normal',
    headerAndFooter: find('#export-header-footer')?.checked ?? Boolean(settings.exportHeaderFooter),
    autoToc: find('#export-auto-toc')?.checked ?? Boolean(settings.exportAutoToc),
    includeHighlights,
    includeHighlightSummary,
  };
  const text = documentSession.source;
  const name = documentInfo.name;
  const path = documentInfo.path;
  const cleanTitle = name.replace(/\.(md|markdown|txt)$/i, '');
  const confirmed = exportImageConfirmation?.source === text && exportImageConfirmation.path === path && exportImageConfirmation.format === format;
  find('#export-submit').disabled = true;
  find('#export-format').disabled = true;
  find('#export-status').textContent = '正在准备完整文档...';
  try {
    await recoveryWriter?.flush().catch(() => {});
    const { prepareExport, createWord, captureReadingTypography } = await import('./export-document.js');
    const typography = format === 'docx' ? await captureReadingTypography(richEditor.view.dom) : undefined;
    const exportHighlights = (includeHighlights || includeHighlightSummary) ? serializeHighlights(text, documentSession.highlights) : [];
    const snapshot = await prepareExport(text, {
      title: cleanTitle, colors: settings.codeColors || {},
      typography,
      pageOptions,
      highlights: exportHighlights,
      allowMissingImages: confirmed ? new Set(exportImageConfirmation.issues.map(issue => issue.path)) : false,
      signal: controller.signal, readAsset: path => call('readAsset', { path }),
      onProgress: (current, total) => { find('#export-status').textContent = `正在生成图片与图表 ${current}/${total}`; },
    });
    controller.signal.throwIfAborted();
    find('#export-status').textContent = '正在生成 ' + format.toUpperCase() + '...';
    const payload = format === 'docx'
      ? { format, name, data: await createWord(snapshot, { signal: controller.signal }) }
      : {
          format,
          name,
          title: cleanTitle,
          html: format === 'html' ? (snapshot.interactiveHtml || snapshot.html) : snapshot.html,
          pageSize: pageOptions.pageSize,
          orientation: pageOptions.orientation,
          margins: pageOptions.margins,
          headerAndFooter: pageOptions.headerAndFooter,
          autoToc: pageOptions.autoToc,
        };
    controller.signal.throwIfAborted();
    const result = await call('export', payload);
    if (result) { find('#export-dialog').close(); toast('已导出 ' + format.toUpperCase()); }
    else find('#export-status').textContent = '已取消导出';
  } catch (error) {
    if (error.name !== 'AbortError') {
      find('#export-status').textContent = error.message;
      if (error.name === 'ImageExportError') {
        exportImageConfirmation = { source: text, path, format, issues: error.issues };
        find('#export-submit').textContent = '继续导出';
      } else {
        exportImageConfirmation = null;
        find('#export-submit').textContent = '导出';
        showError(error);
      }
    }
  } finally {
    if (exportController === controller) exportController = null;
    find('#export-submit').disabled = false;
    find('#export-format').disabled = false;
  }
});
find('#interface-family-input').addEventListener('change', event => {
  settings.interfaceTheme = Object.keys(interfaceThemes).find(key => interfaceThemes[key].family === event.target.value);
  applySettings();
});
for (const input of document.querySelectorAll('[data-paper-family]')) input.addEventListener('change', event => {
  settings[input.dataset.paperFamily] = Object.keys(themes).find(key => themes[key].family === event.target.value);
  applySettings();
});
find('#font-input').addEventListener('input', event => { settings.fontSize = Number(event.target.value); applySettings(); });
find('#outline-side-input').addEventListener('change', event => { settings.outlineSide = event.target.value; applySettings(); });
find('#outline-wrap-input').addEventListener('change', event => { settings.outlineWrap = event.target.checked; applySettings(); });
find('#reading-font-input').addEventListener('change', event => { settings.readingFont = event.target.value; applySettings(); });
find('#heading-font-input').addEventListener('change', event => { settings.headingFont = event.target.value; applySettings(); });
find('#table-font-input').addEventListener('change', event => { settings.tableFont = event.target.value; applySettings(); });
find('#quote-font-input').addEventListener('change', event => { settings.quoteFont = event.target.value; applySettings(); });
find('#code-font-input').addEventListener('change', event => { settings.codeFont = event.target.value; applySettings(); });
find('#line-height-input').addEventListener('input', event => { settings.lineHeight = Number(event.target.value); applySettings(); });
find('#paragraph-gap-input').addEventListener('input', event => { settings.paragraphGap = Number(event.target.value); applySettings(); });
find('#reading-width-input').addEventListener('input', event => {
  settings.readingWidth = Number(event.target.value);
  settings.readingFullWidth = false;
  applySettings();
});
find('#reading-full-width-input').addEventListener('change', event => {
  settings.readingFullWidth = event.target.checked;
  applySettings();
});
find('#paper-input').addEventListener('change', event => { settings.paperTexture = event.target.checked; applySettings(); });
find('#opacity-input').addEventListener('input', event => { settings.opacity = Number(event.target.value) / 100; applySettings(); });
find('#sync-input').addEventListener('change', event => { settings.syncScroll = event.target.checked; applySettings(); });
find('#restore-reading-input').addEventListener('change', event => { settings.restoreReadingPosition = event.target.checked; applySettings(); });
find('#search-results-input').addEventListener('change', event => { settings.searchResults = event.target.checked; applySettings(); });
find('#ctrl-wheel-input').addEventListener('change', event => { settings.ctrlWheelZoom = event.target.checked; applySettings(); });
find('#separate-windows-input').addEventListener('change', event => { settings.separateWindows = event.target.checked; applySettings(); });
find('#auto-update-input')?.addEventListener('change', event => { settings.autoCheckUpdate = event.target.checked; applySettings(); });
let wheelZoomAt = 0;
find('#workspace').addEventListener('wheel', event => {
  if (!event.ctrlKey || event.altKey || event.metaKey || !event.deltaY || settings.ctrlWheelZoom === false) return;
  event.preventDefault(); event.stopPropagation();
  const now = performance.now();
  if (now - wheelZoomAt < 65) return;
  wheelZoomAt = now;
  action(event.deltaY < 0 ? 'zoom-in' : 'zoom-out').catch(showError);
}, { passive: false, capture: true });
find('#source-line-numbers-input')?.addEventListener('change', event => { settings.sourceLineNumbers = event.target.checked; applySettings(); });
find('#source-spellcheck-input')?.addEventListener('change', event => { settings.sourceSpellcheck = event.target.checked; applySettings(); });
find('#focus-spotlight-input')?.addEventListener('change', event => { settings.focusSpotlight = event.target.checked; applySettings(); });
find('#reading-progress-input')?.addEventListener('change', event => { settings.showReadingProgress = event.target.checked; applySettings(); });
find('#compress-input').addEventListener('change', event => { settings.compress = event.target.checked; applySettings(); });
find('#image-folder-input')?.addEventListener('change', event => { settings.imageFolderMode = event.target.value; applySettings(); });
find('#embed-images-input').addEventListener('change', event => {
  const requested = event.target.checked;
  event.target.checked = settings.embedImages === true;
  if (requested && !settings.embedImages) { find('#embed-warning-dialog').returnValue = ''; find('#embed-warning-dialog').showModal(); }
  else { settings.embedImages = false; applySettings(); }
});
find('#embed-warning-dialog').addEventListener('close', () => {
  if (find('#embed-warning-dialog').returnValue === 'enable') { settings.embedImages = true; applySettings(); }
  else find('#embed-images-input').checked = settings.embedImages === true;
});
find('#code-color-language').addEventListener('change', event => { codeColorScope = event.target.value; applySettings(false); });
for (const input of document.querySelectorAll('[data-code-color]')) input.addEventListener('input', event => {
  settings.codeColors = { ...settings.codeColors, [codeColorScope]: { ...settings.codeColors?.[codeColorScope], [input.dataset.codeColor]: event.target.value } };
  applySettings();
});
find('#speech-voice-input').addEventListener('change', event => {
  settings.speechVoice = normalizeSpeechVoice(event.target.value);
  applySettings();
  speechController.updateVoiceOrRate(true);
});
find('#speech-bar-voice').addEventListener('change', event => {
  settings.speechVoice = normalizeSpeechVoice(event.target.value);
  applySettings();
  speechController.updateVoiceOrRate(true);
});
find('#speech-pitch-input').addEventListener('change', event => {
  settings.speechPitch = normalizeSpeechPitch(event.target.value);
  applySettings();
  speechController.updateVoiceOrRate(true);
});
find('#speech-bar-pitch').addEventListener('change', event => {
  settings.speechPitch = normalizeSpeechPitch(event.target.value);
  applySettings();
  speechController.updateVoiceOrRate(true);
});
find('#speech-stop-mode-input').addEventListener('change', event => {
  settings.speechStopMode = event.target.value;
  applySettings();
  if (speechController.active) speechController.configureStopTimer();
});
find('#speech-bar-stop-mode').addEventListener('change', event => {
  settings.speechStopMode = event.target.value;
  applySettings();
  if (speechController.active) speechController.configureStopTimer();
});
find('#speech-skip-code-input').addEventListener('change', event => {
  settings.speechSkipCode = event.target.checked;
  applySettings();
});
find('#speech-provider-input').addEventListener('change', event => {
  settings.speechProvider = event.target.value === 'openai' ? 'openai' : 'edge';
  applySettings();
  speechController.updateVoiceOrRate(true);
});
for (const [selector, key] of [
  ['#speech-endpoint-input', 'speechEndpoint'],
  ['#speech-model-input', 'speechModel'],
  ['#speech-custom-voice-input', 'speechCustomVoice'],
  ['#speech-api-key-input', 'speechApiKey'],
]) {
  find(selector).addEventListener('change', event => {
    settings[key] = event.target.value.trim();
    applySettings();
  });
}
find('#speech-rate-input').addEventListener('input', event => {
  settings.speechRate = normalizeSpeechRate(event.target.value);
  applySettings();
  speechController.updateVoiceOrRate(false);
});
find('#speech-bar-rate').addEventListener('change', event => {
  settings.speechRate = normalizeSpeechRate(event.target.value);
  applySettings();
  speechController.updateVoiceOrRate(false);
});
find('#search-input').addEventListener('input', scheduleSearch);
find('#search-input').addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); nextMatch(event.shiftKey ? -1 : 1); } if (event.key === 'Escape') toggleSearch(false); });
for (const toggleSelector of ['#case-toggle', '#whole-toggle', '#regex-toggle']) {
  find(toggleSelector)?.addEventListener('click', event => {
    const target = event.currentTarget;
    target.setAttribute('aria-pressed', String(target.getAttribute('aria-pressed') !== 'true'));
    scheduleSearch();
  });
}
find('#workspace-search-input')?.addEventListener('input', scheduleWorkspaceSearch);
find('#workspace-search-input')?.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    event.currentTarget.value = '';
    scheduleWorkspaceSearch();
  }
});
for (const wsToggle of ['#workspace-case-toggle', '#workspace-regex-toggle']) {
  find(wsToggle)?.addEventListener('click', event => {
    const target = event.currentTarget;
    target.setAttribute('aria-pressed', String(target.getAttribute('aria-pressed') !== 'true'));
    scheduleWorkspaceSearch();
  });
}
find('#highlight-index-search')?.addEventListener('input', event => {
  highlightIndexSearchQuery = event.target.value;
  renderHighlightIndexPopover();
  updateNavigation();
});
find('#highlight-index-search')?.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    if (event.currentTarget.value) {
      event.preventDefault();
      event.stopPropagation();
      event.currentTarget.value = '';
      highlightIndexSearchQuery = '';
      renderHighlightIndexPopover();
      updateNavigation();
    }
  } else if (event.key === 'Enter') {
    event.preventDefault();
    navigateHighlightStep(event.shiftKey ? -1 : 1);
  }
});
find('#workspace-marks-search')?.addEventListener('input', event => {
  workspaceMarksSearchQuery = event.target.value;
  renderWorkspaceMarksList();
});
find('#workspace-marks-search')?.addEventListener('keydown', event => {
  if (event.key === 'Escape' && event.currentTarget.value) {
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.value = '';
    workspaceMarksSearchQuery = '';
    renderWorkspaceMarksList();
  }
});
function renderShortcuts(overrides) {
  find('#shortcuts-list').replaceChildren();
  find('#shortcut-error').textContent = '';
  for (const command of shortcutCommands) {
    const label = document.createElement('label');
    label.className = 'shortcut-row';
    const name = document.createElement('span'); name.textContent = command.label;
    const input = document.createElement('input');
    input.className = 'hotkey-input'; input.readOnly = true;
    input.dataset.shortcutCommand = command.id; input.value = shortcutFor(command, overrides);
    input.setAttribute('aria-label', command.label + '快捷键'); input.placeholder = '未设置';
    input.addEventListener('keydown', event => {
      if (event.key === 'Tab') return;
      if (event.key === 'Escape') { input.blur(); return; }
      event.preventDefault(); event.stopPropagation();
      if (['Delete', 'Backspace'].includes(event.key) && !event.ctrlKey && !event.altKey) input.value = '';
      else { const shortcut = shortcutFromEvent(event); if (shortcut) input.value = shortcut; }
      find('#shortcut-error').textContent = '';
    });
    label.append(name, input); find('#shortcuts-list').append(label);
  }
}
document.addEventListener('keydown', event => {
  if (event.target.closest('.hotkey-input') || event.isComposing || event.keyCode === 229) return;
  const slashMenuEl = find('#slash-menu');
  if (slashMenuEl && !slashMenuEl.hidden && slashFilteredItems.length > 0) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      event.stopPropagation();
      const delta = event.key === 'ArrowDown' ? 1 : -1;
      slashActiveIndex = (slashActiveIndex + delta + slashFilteredItems.length) % slashFilteredItems.length;
      renderSlashMenu();
      return;
    }
    if (event.key === 'Enter' || event.key === 'Tab') {
      event.preventDefault();
      event.stopPropagation();
      const chosen = slashFilteredItems[slashActiveIndex];
      if (chosen) executeSlashCommand(chosen.id);
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeSlashMenu();
      return;
    }
  }
  if (event.key === 'Escape') {
    const openDialog = document.querySelector('dialog[open]:not(#workspace-close-dialog)');
    if (openDialog) {
      event.preventDefault();
      if (openDialog.id === 'update-dialog' && updatingSelf) return;
      if (openDialog.id === 'export-dialog') exportController?.abort();
      openDialog.close('cancel');
      return;
    }
    if (!find('#slash-menu').hidden) { closeSlashMenu(); return; }
    if (!find('#folder-context-menu').hidden) { closeFolderContextMenu(); return; }
    if (!find('#word-stats-popover').hidden) { closeWordStatsPopover(); return; }
    if (!find('#highlight-index-popover').hidden) { closeHighlightIndexPopover(); return; }
    if (find('#table-tools')?.dataset.moreOpen === 'true') { setTableMoreMenuOpen(false); return; }
    if (!find('#selection-tools').hidden) find('#selection-tools').hidden = true;
    if (!find('#image-tools').hidden) hideImageTools(true);
  }
  if (find('#diagram-dialog')?.open && galleryImages.length > 1 && (event.key === 'ArrowLeft' || event.key === 'ArrowRight') && !event.ctrlKey && !event.metaKey && !event.altKey) {
    event.preventDefault();
    stepImageGallery(event.key === 'ArrowRight' ? 1 : -1).catch(showError);
    return;
  }
  if (find('#diagram-dialog')?.open && !currentDiagramCode && event.key.toLowerCase() === 'r' && !event.ctrlKey && !event.metaKey && !event.altKey) {
    event.preventDefault();
    rotateDiagramImage90();
    return;
  }
  if (find('#diagram-dialog')?.open && event.key.toLowerCase() === 'b' && !event.ctrlKey && !event.metaKey && !event.altKey) {
    event.preventDefault();
    cycleDiagramBackdrop();
    return;
  }
  if (event.target.closest('dialog')) return;
  if (workspaceEnabled && (event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'w') {
    event.preventDefault();
    closeDocuments(event.shiftKey ? workspaceEntries().map(entry => entry.id) : [recoveryDocumentId]).catch(showError);
    return;
  }
  if (workspaceEnabled && event.ctrlKey && event.key === 'Tab') {
    event.preventDefault();
    const entries = workspaceEntries(); const index = entries.findIndex(entry => entry.id === recoveryDocumentId);
    if (entries.length) switchDocument(entries[(index + (event.shiftKey ? -1 : 1) + entries.length) % entries.length].id).catch(showError);
    return;
  }
  if (workspaceBusy || closingWorkspace) return;
  if ((event.ctrlKey || event.metaKey) && event.shiftKey && !event.altKey && event.key.toLowerCase() === 'v' && !event.target.closest('input, textarea, select')) {
    plainTextPasteUntil = performance.now() + 500;
  }
  const command = commandFromEvent(event, settings.shortcuts || {});
  if (command === 'command-palette') {
    event.preventDefault(); event.stopPropagation();
    action('command-palette').catch(showError);
    return;
  }
  const formInput = event.target.closest('input, textarea, select');
  if (formInput) return;
  if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'x') {
    const selectedImg = richEditor.getSelectedImageInfo() || pinnedImageTarget;
    if (activePane === 'rich' && settings.rich && selectedImg) {
      event.preventDefault();
      event.stopPropagation();
      cutActiveImage(selectedImg).catch(showError);
      return;
    }
  }
  if ((event.key === 'Delete' || event.key === 'Backspace') && !event.ctrlKey && !event.metaKey && !event.altKey && activePane === 'rich' && settings.rich) {
    const selectedImg = richEditor.getSelectedImageInfo();
    if (selectedImg) {
      event.preventDefault();
      event.stopPropagation();
      hideImageTools(true);
      richEditor.deleteImageAt(selectedImg.pos);
      return;
    }
  }
  if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && event.key.toLowerCase() === 'd') {
    const canToggleInSource = Boolean(toggleMarkdownTaskDueDate(documentSession.source, selection.from));
    if (canToggleInSource || (activePane === 'rich' && settings.rich)) {
      const todayIso = formatLocalIsoDate();
      if (activePane === 'rich' && settings.rich) {
        const richRes = richEditor.toggleActiveTaskDueDate(todayIso);
        if (richRes) {
          event.preventDefault();
          event.stopPropagation();
          toast(richRes.action === 'removed' ? '已移除任务今日截止标记（Ctrl+Z 可撤销）' : `已标记今日截止 📅 ${richRes.date}（Ctrl+Z 可撤销）`);
          return;
        }
      }
      if (canToggleInSource) {
        event.preventDefault();
        event.stopPropagation();
        action('task-due-today').catch(showError);
        return;
      }
    }
  }
  if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
    if (activePane === 'source' && settings.source) {
      const dir = event.key === 'ArrowUp' ? -1 : 1;
      const moved = moveMarkdownTaskLine(documentSession.source, selection.from, dir);
      if (moved) {
        event.preventDefault();
        event.stopPropagation();
        changeDocument({ from: 0, to: documentSession.source.length, insert: moved.source }, 'command');
        richEditor.flush();
        selection = { from: moved.cursorOffset, to: moved.cursorOffset };
        setSelection(moved.cursorOffset, moved.cursorOffset);
        sourceEditor.focus();
        toast(dir < 0 ? '已上移当前待办项（可 Ctrl+Z 撤销）' : '已下移当前待办项（可 Ctrl+Z 撤销）');
        return;
      }
    }
  }
  if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
    event.preventDefault();
    event.stopPropagation();
    navigateJumpHistory(event.key === 'ArrowLeft' ? -1 : 1);
    return;
  }
  if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && (event.key === '[' || event.key === ']')) {
    event.preventDefault();
    event.stopPropagation();
    navigateHighlightStep(event.key === '[' ? -1 : 1);
    return;
  }
  if (command) {
    event.preventDefault(); event.stopPropagation();
    action(command).catch(showError);
  } else if (shortcutCommands.some(command => command.shortcut === shortcutFromEvent(event))) {
    event.preventDefault(); event.stopPropagation();
  }
}, true);
find('#splitter').addEventListener('pointerdown', event => {
  event.preventDefault();
  const splitter = event.currentTarget;
  splitter.setPointerCapture(event.pointerId);
  const move = pointer => {
    const bounds = find('#workspace').getBoundingClientRect();
    const ratio = Math.max(0.25, Math.min(0.75, (pointer.clientX - bounds.left) / bounds.width));
    find('#workspace').style.setProperty('--split', ratio * 100 + '%');
  };
  splitter.addEventListener('pointermove', move);
  splitter.addEventListener('pointerup', () => splitter.removeEventListener('pointermove', move), { once: true });
});
find('#splitter').addEventListener('keydown', event => {
  if (['ArrowLeft', 'ArrowRight'].includes(event.key)) {
    event.preventDefault();
    const current = parseFloat(find('#workspace').style.getPropertyValue('--split')) || 48;
    find('#workspace').style.setProperty('--split', Math.min(75, Math.max(25, current + (event.key === 'ArrowLeft' ? -5 : 5))) + '%');
  }
});
window.addEventListener('inklet:save', () => save());
window.addEventListener('inklet:updateAvailable', event => {
  const detail = event.detail || {};
  const manifest = detail.manifest || detail;
  if (!manifest?.latestVersion) return;
  updateManifest = manifest;
  syncUpdateIndicators();
  const shouldAutoPopup = detail.autoPopup !== false &&
    settings.autoCheckUpdate !== false &&
    autoPromptedVersionInSession !== manifest.latestVersion;
  if (shouldAutoPopup) {
    autoPromptedVersionInSession = manifest.latestVersion;
    const blockingDialog = document.querySelector('dialog[open]:not(#about-dialog):not(#update-dialog)');
    if (blockingDialog) {
      blockingDialog.addEventListener('close', () => {
        if (settings.autoCheckUpdate !== false) openUpdateModal(manifest);
      }, { once: true });
    } else {
      openUpdateModal(manifest);
    }
  }
});
window.addEventListener('inklet:updateProgress', event => {
  const detail = event.detail || {};
  if (detail.stage && find('#update-security-text')) {
    find('#update-security-text').textContent = detail.stage;
  }
  if (typeof detail.percent === 'number') {
    const clamped = Math.max(0, Math.min(100, Math.round(detail.percent)));
    if (find('#update-progress-percent')) {
      find('#update-progress-percent').hidden = false;
      find('#update-progress-percent').textContent = `${clamped}%`;
    }
    if (find('#update-progress-track')) find('#update-progress-track').hidden = false;
    if (find('#update-progress-fill')) find('#update-progress-fill').style.width = `${clamped}%`;
  }
});
window.addEventListener('inklet:open', event => workspaceEnabled ? addOpenedDocuments(event.detail).catch(showError) : loadDocument(event.detail));
window.addEventListener('inklet:settingsChanged', event => { settings = { ...settings, ...event.detail }; applySettings(false); });
window.addEventListener('inklet:selectDocument', event => { windowGate.then(() => switchDocument(event.detail.documentId)).catch(showError); });
window.addEventListener('inklet:detachReady', event => { finishDetach(event.detail.token).catch(showError); });
window.addEventListener('inklet:detachCancelled', event => { if (detaching?.token === event.detail.token) releaseTransfer(event.detail.message); });
window.addEventListener('inklet:detachCommitted', () => {
  incomingTransfer = null; find('#app').inert = false; delete find('#app').dataset.windowTransfer;
  releaseWindowGate?.(); releaseWindowGate = null; windowGate = Promise.resolve();
  updateStatus(); if (dirty()) recoveryWriter?.schedule();
});
window.addEventListener('inklet:closeWorkspace', () => closeDocuments([...workspace.entries.keys()], true).catch(showError));
let queuedOpen = Promise.resolve();
window.addEventListener('inklet:openRequest', event => {
  queuedOpen = queuedOpen.then(async () => {
    await windowGate;
    if (!workspaceEnabled && !await confirmDiscard()) { await call('dismissOpen', { id: event.detail.id }); return; }
    const opened = await call('openRequested', { id: event.detail.id });
    if (opened) { if (workspaceEnabled) await addOpenedDocuments(opened); else await loadDocument(opened); }
  }).catch(showError);
});
window.addEventListener('inklet:folderTreeChanged', () => {
  if (mountedFolderState.rootPath) {
    refreshAllExpandedFolderDirectories().catch(() => {});
  }
});
window.addEventListener('inklet:externalChange', event => {
  if (event.detail?.documentId && event.detail.documentId !== recoveryDocumentId) {
    const entry = workspace.entries.get(event.detail.documentId);
    if (entry) { entry.changedExternally = true; renderWorkspace(); }
    return;
  }
  if (event.detail?.path && event.detail.path !== documentInfo.path) return;
  externalRetry = 0;
  queueExternalRefresh();
});
document.addEventListener('compositionstart', () => { composing = true; });
document.addEventListener('compositionend', () => { composing = false; if (externalRefreshQueued) queueExternalRefresh(); resumeDocumentSwitch(); });
window.addEventListener('blur', () => { recoveryWriter?.flush().catch(() => {}); readingTracker?.flush().catch(() => {}); });
document.addEventListener('visibilitychange', () => { if (document.hidden) { recoveryWriter?.flush().catch(() => {}); readingTracker?.flush().catch(() => {}); } });
window.addEventListener('beforeunload', event => { if (!desktop && [...workspace.entries.values()].some(entry => entry.state ? entry.state.savedRevision !== entry.state.session.revision : entry.dirty)) { event.preventDefault(); event.returnValue = ''; } });

applySettings(false); updateStatus(); updateNavigation(); setNavigationTab(navigationTab);
if (incomingTransfer) { find('#app').inert = true; find('#app').dataset.windowTransfer = 'receiving'; }
Promise.resolve(startupState).then(async response => {
  if (response.mountedFolder?.rootPath) {
    hydrateMountedFolder(response.mountedFolder);
  }
  if (response.recovery) {
    readOnlyRecovery = response.recovery;
    find('#edit-title').textContent = '恢复未保存的文档';
    find('#edit-content').innerHTML = '<p id="recovery-name"></p>';
    find('#recovery-name').textContent = (response.recovery.name || '未命名.md') + (response.recovery.recoveredPreviousSnapshot || response.recovery.recoveredPartialJournal ? '（最新记录不完整，将恢复最后有效副本）' : '');
    dialogApply = async () => {
      try { const restored = await call('recover', readOnlyRecovery); await loadDocument(restored, true); readOnlyRecovery = null; }
      catch (error) { showError(error); }
    };
    find('#edit-dialog').showModal();
  }
  if (response.startupWarning) {
    if (response.recovery) toast(response.startupWarning.message, true);
    else {
      find('#history-error-message').textContent = response.startupWarning.message;
      find('#history-error-path').textContent = response.startupWarning.path || '';
      find('#history-error-dialog').showModal();
    }
  }
  if (startupSession) {
    await document.fonts.ready;
    const restoredSelection = startupSession.selection || { from: 0, to: 0 };
    selection = { from: restoredSelection.from, to: restoredSelection.to };
    activePane = startupSession.view?.activePane || 'rich';
    sourceEditor.view.dispatch({ selection: { anchor: Math.min(selection.from, documentSession.source.length), head: Math.min(selection.to, documentSession.source.length) } });
    if (selection.from > 0 || selection.to > 0) {
      richEditor.reveal(selection.from, selection.to, true, false);
    }
    scrollSync.reset();
    sourceEditor.view.scrollDOM.scrollTop = startupSession.view?.sourceTop || 0;
    find('#rich-editor').scrollTop = startupSession.view?.richTop || 0;
    find('#search-input').value = startupSession.search?.query || '';
    find('#replace-input').value = startupSession.search?.replacement || '';
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    sourceEditor.view.scrollDOM.scrollTop = startupSession.view?.sourceTop || 0;
    find('#rich-editor').scrollTop = startupSession.view?.richTop || 0;
  }
  await initializeReadingPosition(!startupSession && !startupDocument.restored);
  if (desktop) {
    await call('ready');
    if (settings.autoCheckUpdate !== false) {
      setTimeout(() => {
        if (!updateManifest && settings.autoCheckUpdate !== false) {
          handleCheckUpdate(false).catch(() => {});
        }
      }, 650);
    }
  }
  if (startupDocument.restored) { toast('已恢复未保存的文档；其他恢复草稿保留在工作空间。'); recoveryWriter?.schedule(); }
  performance.mark('inklet-ready');
  if (startupError) showError(startupError);
  if (startupDocument.historyWarning) showError(new Error(startupDocument.historyWarning));
}).catch(showError);

if (import.meta.env.DEV) window.inkletTest = {
  load: async input => {
    const payload = typeof input === 'string'
      ? { text: input, name: 'test.md' }
      : { text: input?.text ?? '', name: input?.name || 'test.md', ...(input?.path !== undefined ? { path: input.path || null } : {}) };
    await loadDocument(payload);
    setNavigationTab('outline');
  },
  add: data => addOpenedDocuments(data),
  switch: id => switchDocument(id),
  close: ids => closeDocuments(ids),
  mountMockFolder: async vault => {
    window.__INKLET_MOCK_FOLDER__ = vault;
    await openMountedFolder(vault?.rootPath || '');
  },
  openCommandPalette: query => openCommandPalette(query || ''),
  flushWordCount: () => flushWordCount(),
  get wordCountSchedulerState() {
    return {
      hasPendingWordCount: Boolean(pendingWordCountDoc),
      hasIdleHandle: wordCountIdleHandle !== null,
      idleRuns: wordCountScheduleRuns,
      threshold: LARGE_DOC_IDLE_THRESHOLD,
    };
  },
  get workspace() { return workspace; },
  get source() { return documentSession.source; },
  get marks() { return documentSession.highlights; },
  get sourceEditor() { return sourceEditor; },
  get richEditor() { return richEditor; },
  get revision() { return documentSession.revision; },
  triggerUpdate: (manifest, autoPopup = true) => window.dispatchEvent(new CustomEvent('inklet:updateAvailable', { detail: { hasUpdate: true, autoPopup, manifest } })),
  select: (from, to, pane = 'source') => { activePane = pane; if (pane === 'source') { sourceEditor.reveal(from, to); sourceEditor.focus(); } else { richEditor.reveal(from, to); richEditor.focus(); } setSelection(from, to); },
};