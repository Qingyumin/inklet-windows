import '@fontsource/manrope/400.css';
import '@fontsource/manrope/600.css';
import '@fontsource/manrope/700.css';
import '@fontsource/literata/400.css';
import '@fontsource/literata/600.css';
import 'prosemirror-view/style/prosemirror.css';
import 'prosemirror-tables/style/tables.css';
import './inklet.css';
import { createIcons, FilePlus2, FolderOpen, Save, SaveAll, Download, PanelLeftClose, PanelLeftOpen, Code2, BookOpen, Search, Settings2, Info, Focus, AlignCenter, Undo2, Redo2, Bold, Italic, Strikethrough, Heading1, Heading2, Heading3, Heading4, List, ListOrdered, Quote, ImagePlus, Table2, Sigma, Workflow, Link, Highlighter, X, ChevronUp, ChevronDown, Eraser, Columns2, Rows3, Trash2, FileText, MoreHorizontal, Printer, Check, ZoomIn, ZoomOut, ArrowUpRight, History, Maximize, ArrowUpToLine, CornerUpLeft, Volume2, Pause, Play, Square, SkipBack, SkipForward, Plus, Copy, Minus } from 'lucide';
import { DocumentSession, highlightColors, minimalChange, serializeHighlights, restoreHighlights } from '../../core/document.mjs';
import { RecoveryWriter } from '../../core/recovery.mjs';
import { DocumentWorkspace, createDocumentState } from '../../core/workspace.mjs';
import { shortcutCommands, shortcutFor, shortcutFromEvent, validateShortcuts, commandFromEvent } from '../../core/shortcuts.mjs';
import { SourceEditor } from './source-editor.js';
import { RichEditor } from './rich-editor.js';
import { ScrollSynchronizer } from './scroll-sync.js';
import { ReadingPositionTracker, resolveReadingPosition } from './reading-position.js';
import { outlineOf, imageInsertion, wordStatistics } from './markdown.js';
import { call, assetUrl, desktop, digest, selectDocument } from './bridge.js';
import { sample } from './sample.js';
import { codeLanguages, codeColorDefaults, codeColorLabels, codePalette } from './code-highlighting.js';
import { headingIntent } from './document-toc.js';
import { groupSearchMatches, captureSearchCursor, mapSearchCursor, resolveSearchCursor, stepSearchCursor } from './search-engine.js';
import { renderMarkup } from './renderers.js';
import { interfaceFamilies, interfaceThemes, paperFamilies, paperThemes as themes, paneCodeColors } from './appearance.js';
import { isImagePlaceholder } from './image-references.js';
import { SpeechController, speechVoices, speechPitches, speechStopModes, renderSpeechVoiceOptions, defaultSpeechVoice, defaultSpeechRate, defaultSpeechPitch, normalizeSpeechVoice, normalizeSpeechRate, normalizeSpeechPitch } from './speech-reader.js';

const iconSet = { FilePlus2, FolderOpen, Save, SaveAll, Download, PanelLeftClose, PanelLeftOpen, Code2, BookOpen, Search, Settings2, Info, Focus, AlignCenter, Undo2, Redo2, Bold, Italic, Strikethrough, Heading1, Heading2, Heading3, Heading4, List, ListOrdered, Quote, ImagePlus, Table2, Sigma, Workflow, Link, Highlighter, X, ChevronUp, ChevronDown, Eraser, Columns2, Rows3, Trash2, FileText, MoreHorizontal, Printer, Check, ZoomIn, ZoomOut, ArrowUpRight, History, Maximize, ArrowUpToLine, CornerUpLeft, Volume2, Pause, Play, Square, SkipBack, SkipForward, Plus, Copy, Minus };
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
  ['0.11.24', '选中快插与斜杠菜单、5色Callout与交互任务列表、图片工具栏与资产归档、脚注悬停与上下标高亮、多文档标签栏与目录思维导图、代码块增强与富文本/长图卡片导出，统一全弹窗视觉并修复热更新重启锁', '2026-12-02'],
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

document.querySelector('#app').innerHTML = `
  <header class="app-header">
    <div class="brand"><img class="brand-logo" src="/inklet.png?v=transparent-20261009" width="44" height="44" alt="Inklet 墨点标志"><span class="brand-copy"><span class="brand-name">Inklet <small>墨点</small></span><span class="brand-tagline">轻快落笔，顺手成文。</span></span></div>
    <div class="file-heading"><span id="file-name"></span><span id="dirty-dot" hidden></span><div class="workspace-tab-bar" id="workspace-tab-bar" role="tablist" aria-label="多文档标签栏"></div></div>
    <div class="header-actions">
      ${button('file-plus-2', '新建', 'new')}${button('folder-open', '打开文件', 'open')}${button('save', '保存', 'save')}${button('save-all', '另存为', 'save-as')}
      ${button('download', '导出文档', 'print')}
      <span class="tool-separator"></span>${button('search', '查找与替换', 'search')}${button('settings-2', '阅读设置', 'settings')}
      <button type="button" class="update-pill-button" id="update-pill-button" data-action="open-update-modal" hidden title="发现新版本，点击打开一键在线更新"><span class="update-pill-dot" aria-hidden="true"></span><span id="update-pill-text">发现新版</span></button>
      ${button('info', '软件说明', 'about', 'aria-haspopup="dialog" aria-controls="about-dialog"')}
    </div>
  </header>
  <div class="app-body">
    <aside class="sidebar" id="document-sidebar" aria-label="文档导航">
      <div class="sidebar-heading workspace-tabs"><div class="nav-tabs" role="tablist" aria-label="文档导航视图"><button type="button" role="tab" data-tab="workspace">工作空间 <span id="workspace-count">0</span></button><button type="button" role="tab" data-tab="outline">目录</button><button type="button" role="tab" data-tab="marks">标记 <span id="mark-count">0</span></button></div>${button('panel-left-close', '收起文档导航', 'sidebar')}</div>
      <div id="workspace-panel"><div class="workspace-commands">${button('folder-open', '打开多个文件', 'open')}${button('save-all', '保存全部文件', 'save-workspace')}${button('arrow-up-right', '在独立窗口中打开当前文件', 'detach-file', 'id="detach-file-button"')}${button('x', '关闭全部文件', 'close-workspace')}</div><div id="workspace-files" role="list" aria-label="已打开文件"></div></div>
      <button class="current-file" id="active-file-label" data-action="document" hidden><span>${icon('file-text')}</span><span id="sidebar-file"></span></button>
      <div class="outline-filter-bar" id="outline-filter-bar" hidden><input type="search" id="outline-filter-input" class="outline-filter-input" placeholder="筛选章节..." aria-label="筛选章节" autocomplete="off"><button type="button" class="icon-button outline-mindmap-btn" data-action="open-mindmap" title="章节结构思维导图" aria-label="章节结构思维导图">${icon('workflow')}</button></div>
      <nav id="outline" aria-label="文档目录" hidden></nav><div id="marks-list" hidden></div>
      <div class="sidebar-footer"><span class="local-indicator"></span><span>本地文档</span><small>${releaseNotes[0][0]}</small></div>
      <div class="sidebar-resizer" id="sidebar-resizer" role="separator" aria-label="调整文档导航宽度" aria-controls="document-sidebar" aria-orientation="vertical" tabindex="0" title="拖动调整导航宽度，双击恢复默认"></div>
    </aside>
    <main class="main-area">
      <div class="toolbar" role="toolbar" aria-label="编辑工具">
        <div class="toolbar-tools">
          ${button('panel-left-open', '显示或关闭目录', 'sidebar')}${button('undo-2', '撤销', 'undo')}${button('redo-2', '重做', 'redo')}
          <span class="tool-separator"></span><div class="toolbar-dropdown-group" id="heading-dropdown-group">${button('heading-2', '标题', 'heading')}<button type="button" class="icon-button combo-arrow-button" title="选择标题层级" aria-label="选择标题层级" data-action="heading-menu-toggle" aria-haspopup="menu" aria-expanded="false">${icon('chevron-down')}</button><div class="toolbar-menu" id="heading-menu" role="menu" aria-label="标题层级" hidden><button type="button" class="toolbar-menu-item" role="menuitem" data-action="heading-1"><strong>H1</strong><span>一级标题</span></button><button type="button" class="toolbar-menu-item" role="menuitem" data-action="heading-2"><strong>H2</strong><span>二级标题</span></button><button type="button" class="toolbar-menu-item" role="menuitem" data-action="heading-3"><strong>H3</strong><span>三级标题</span></button><button type="button" class="toolbar-menu-item" role="menuitem" data-action="heading-4"><strong>H4</strong><span>四级标题</span></button><button type="button" class="toolbar-menu-item" role="menuitem" data-action="paragraph"><strong>P</strong><span>普通段落</span></button></div></div>${button('bold', '加粗', 'bold')}${button('italic', '斜体', 'italic')}${button('strikethrough', '删除线', 'strike')}
          <span class="tool-separator"></span>${button('list', '无序列表', 'bullet')}${button('list-ordered', '有序列表', 'ordered')}${button('quote', '引用', 'quote')}${button('link', '插入链接', 'link')}
          <span class="tool-separator"></span>${button('image-plus', '插入图片', 'image')}${button('table-2', '插入表格', 'table')}<div class="toolbar-dropdown-group" id="insert-dropdown-group"><button type="button" class="icon-button toolbar-insert-trigger" title="插入代码块、公式、图表、任务列表或提示块" aria-label="插入扩展块" data-action="insert-menu-toggle" aria-haspopup="menu" aria-expanded="false">${icon('plus')}<span class="insert-trigger-label">插入</span>${icon('chevron-down')}</button><div class="toolbar-menu" id="insert-menu" role="menu" aria-label="插入扩展内容" hidden><button type="button" class="toolbar-menu-item" role="menuitem" title="任务列表" aria-label="任务列表" data-action="task-list">${icon('check')}<span>任务列表</span></button><button type="button" class="toolbar-menu-item" role="menuitem" title="提示高亮块" aria-label="提示高亮块" data-action="callout-note">${icon('info')}<span>提示块 (Callout)</span></button><button type="button" class="toolbar-menu-item" role="menuitem" title="代码块" aria-label="代码块" data-action="code-block">${icon('code-2')}<span>代码块</span></button><button type="button" class="toolbar-menu-item" role="menuitem" title="数学公式" aria-label="数学公式" data-action="math">${icon('sigma')}<span>数学公式</span></button><button type="button" class="toolbar-menu-item" role="menuitem" title="Mermaid 图表" aria-label="Mermaid 图表" data-action="diagram">${icon('workflow')}<span>Mermaid 图表</span></button></div></div>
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
        <div class="search-line"><button type="button" class="icon-button search-replace-toggle" data-action="toggle-replace" title="展开或收起替换" aria-label="展开或收起替换" aria-expanded="true">${icon('chevron-down')}</button>${icon('search')}<input id="search-input" aria-label="查找内容" placeholder="查找" autocomplete="off"><button id="case-toggle" class="text-toggle" title="区分大小写" aria-label="区分大小写" aria-pressed="false">Aa</button><span id="search-count">0 处</span>${button('chevron-up', '上一个匹配', 'previous')}${button('chevron-down', '下一个匹配', 'next')}${button('x', '关闭查找', 'search-close')}</div>
        <div class="search-line search-replace-line" id="search-replace-line"><input id="replace-input" aria-label="替换内容" placeholder="替换为"><button class="small-command" data-action="replace">替换</button><button class="small-command" data-action="replace-all">全部替换</button><small id="search-time"></small></div>
      </section>
      <div id="external-change" class="external-change" role="status" hidden><span id="external-change-message"></span><div><button type="button" class="small-command" data-action="external-view">查看磁盘版本</button><button type="button" class="small-command" data-action="external-save-as">另存当前版本</button></div></div>
      <div id="image-access" class="external-change" role="status" hidden><span>部分图片无法读取，请确认文件路径及格式。</span><div><button type="button" class="small-command" data-action="retry-images">重新加载</button>${button('x', '关闭图片提示', 'dismiss-images')}</div></div>
      <div class="editor-layout">
      <div class="editor-workspace${bootSource && bootRich ? '' : ' one-pane'}" id="workspace">
        <section class="editor-pane source-pane" aria-label="源码面板" ${bootSource ? '' : 'hidden'}><div class="pane-heading"><span>MARKDOWN</span><div><span id="line-info">Ln 1, Col 1</span>${button('x', '关闭源码视图', 'close-source')}</div></div><div id="source-editor"></div></section>
        <div class="splitter" id="splitter" role="separator" aria-label="调整双栏宽度" aria-orientation="vertical" tabindex="0" ${bootSource && bootRich ? '' : 'hidden'}></div>
        <section class="editor-pane rich-pane" aria-label="阅读面板" ${bootRich ? '' : 'hidden'}><div class="pane-heading"><span>阅读与编辑</span><div>${button('volume-2', '朗读本文档', 'read-aloud', 'id="pane-read-aloud-button" aria-pressed="false"')}${button('arrow-up-to-line', '回到文首', 'reading-start')}${button('corner-up-left', '回到上次阅读位置', 'reading-return', 'id="reading-return-button" disabled')}</div></div><div id="rich-editor"></div></section>
        <div class="empty-workspace" id="empty-workspace" ${bootSource || bootRich ? 'hidden' : ''}>${icon('book-open')}<span>视图已关闭</span></div>
      </div>
      <aside id="search-results-panel" class="search-results-panel" aria-label="搜索结果" hidden><div class="search-results-heading"><h2>搜索结果</h2>${button('x', '关闭搜索结果', 'search-results-close')}</div><div id="search-results-summary" class="search-results-summary" role="status"></div><div id="search-results-list" class="search-results-list"></div></aside>
      </div>
      <footer class="status-bar copyright-notice"><div class="status-left"><button type="button" class="history-trigger" data-action="open-history" aria-haspopup="dialog" aria-controls="history-dialog" title="历史记录">${icon('history')}<span>历史记录</span></button><span id="save-state"></span></div>${__INKLET_DONATION__ ? '<div class="copyright-text"><span>© 2026 泰安市岱岳区清云智数企业管理咨询工作室</span><span>版权所有 · 保留所有权利</span></div>' : ''}<div class="status-right"><span id="word-count"></span><span id="selection-count"></span><span class="status-encoding">UTF-8</span><button data-action="zoom-out" aria-label="缩小字体">${icon('zoom-out')}</button><button type="button" id="font-size" class="font-size-reset" data-action="zoom-reset" title="点击重置默认字号 (18px)" aria-label="重置默认字号">18</button><button data-action="zoom-in" aria-label="放大字体">${icon('zoom-in')}</button></div></footer>
    </main>
  </div>
  <dialog id="history-dialog" class="history-dialog" aria-labelledby="history-title"><form method="dialog"><div class="dialog-heading"><h2 id="history-title">历史记录</h2><button class="icon-button" aria-label="关闭历史记录">${icon('x')}</button></div><div id="history-list" class="history-list"></div><div class="dialog-footer"><span id="history-count" role="status"></span><button class="primary-command">关闭</button></div></form></dialog>
  <dialog id="history-error-dialog" class="history-error-dialog" aria-labelledby="history-error-title"><form method="dialog"><div class="dialog-heading"><h2 id="history-error-title">无法打开文件</h2><button class="icon-button" aria-label="关闭文件提示">${icon('x')}</button></div><div class="history-error-content"><p id="history-error-message"></p><p id="history-error-path"></p></div><div class="dialog-footer"><button class="primary-command">确定</button></div></form></dialog>
  <div class="selection-tools" id="selection-tools" role="toolbar" aria-label="阅读高亮" hidden><div class="selection-format-group" role="group" aria-label="文本格式"><button type="button" class="icon-button selection-format-button" data-selection-action="bold" title="加粗选中文字" aria-label="加粗选中文字" aria-pressed="false">${icon('bold')}<span>加粗</span></button><button type="button" class="icon-button selection-format-button" data-selection-action="italic" title="斜体选中文字" aria-label="斜体选中文字" aria-pressed="false">${icon('italic')}<span>斜体</span></button><button type="button" class="icon-button selection-format-button" data-selection-action="strike" title="删除线选中文字" aria-label="删除线选中文字" aria-pressed="false">${icon('strikethrough')}<span>删除线</span></button><button type="button" class="icon-button selection-format-button" data-selection-action="code" title="行内代码" aria-label="行内代码" aria-pressed="false">${icon('code-2')}<span>代码</span></button><button type="button" class="icon-button selection-format-button" data-selection-action="link" title="插入超链接" aria-label="插入超链接" aria-pressed="false">${icon('link')}<span>链接</span></button><button type="button" class="icon-button selection-format-button" data-selection-action="copy" title="复制选中文字" aria-label="复制选中文字">${icon('copy')}<span>复制</span></button><button type="button" class="icon-button selection-format-button" data-selection-action="copy-rich" title="复制为富文本（带内联样式，适配公众号/飞书/Word）" aria-label="复制为富文本">${icon('file-text')}<span>富文本</span></button><button type="button" class="icon-button selection-format-button" data-selection-action="share-card" title="生成精选长图分享卡片" aria-label="生成长图卡片">${icon('image-plus')}<span>卡片</span></button></div><span class="tool-separator"></span><div class="selection-color-group" role="group" aria-label="高亮颜色">${icon('highlighter')}${Object.entries(highlightColors).map(([name, color]) => `<button type="button" class="color-swatch" style="--swatch:${color}" data-color="${name}" title="${swatchNames[name]}高亮" aria-label="${swatchNames[name]}高亮" aria-pressed="false"></button>`).join('')}${button('eraser', '清除高亮', 'clear-highlight')}</div><span class="tool-separator"></span>${button('volume-2', '朗读选中文字', 'speak-selection')}</div>
  <div class="slash-menu" id="slash-menu" role="listbox" aria-label="斜杠快捷插入菜单" hidden></div>
  <div class="image-tools" id="image-tools" role="toolbar" aria-label="图片排版工具" hidden>
    <div class="image-tool-group" role="group" aria-label="图片宽度">
      <button type="button" class="image-tool-btn" data-image-width-action="50" title="宽度 50%" aria-pressed="false">50%</button>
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
      <button type="button" class="image-tool-btn image-tool-icon" data-image-action="zoom" title="灯箱放大查看" aria-label="灯箱放大查看">${icon('zoom-in')}<span>放大</span></button>
      <button type="button" class="image-tool-btn image-tool-icon" data-image-action="copy" title="复制图片 Markdown" aria-label="复制图片 Markdown">${icon('copy')}<span>复制</span></button>
    </div>
  </div>
  <div class="footnote-popover" id="footnote-popover" role="tooltip" aria-label="脚注预览" hidden>
    <div class="footnote-popover-head">
      <span class="footnote-popover-badge" id="footnote-popover-badge">[1]</span>
      <span class="footnote-popover-hint">点击定位至文末脚注</span>
    </div>
    <div class="footnote-popover-body" id="footnote-popover-body"></div>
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
        <label class="checkbox-setting"><input id="compress-input" type="checkbox">插入图片时压缩至最长边 1920 px</label>
        <label class="checkbox-setting"><input id="embed-images-input" type="checkbox">保存时内嵌图片到 MD</label>
        <label class="select-setting" for="image-folder-input">本地图片归档目录<select id="image-folder-input"><option value="inklet">.inklet-assets（隐藏目录 · 默认）</option><option value="assets">assets（通用资源目录）</option><option value="doc-assets">&lt;文档名&gt;.assets（按文档独立目录）</option></select></label>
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
  <dialog id="export-dialog" class="export-dialog" aria-labelledby="export-title"><form id="export-form"><div class="dialog-heading"><h2 id="export-title">导出文档</h2><button type="button" class="icon-button" data-action="export-close" aria-label="关闭导出">${icon('x')}</button></div><div class="export-content"><label class="select-setting" for="export-format">文件格式<select id="export-format"><option value="pdf">PDF</option><option value="html">HTML</option><option value="docx">Word (.docx)</option></select></label><div class="export-quick-actions"><button type="button" class="small-command" data-action="copy-doc-rich">复制全文为富文本</button><button type="button" class="small-command" data-action="open-share-card">生成分享长图卡片</button></div><p id="export-status" role="status"></p></div><div class="dialog-footer"><button type="button" class="small-command" data-action="export-close">取消</button><button type="submit" class="primary-command" id="export-submit">导出</button></div></form></dialog>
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
  <dialog id="diagram-dialog" class="diagram-dialog" aria-labelledby="diagram-title"><div class="dialog-heading"><h2 id="diagram-title">图表</h2><div class="diagram-view-controls">${button('zoom-out', '缩小图表', 'diagram-zoom-out')}<output id="diagram-zoom">100%</output>${button('zoom-in', '放大图表', 'diagram-zoom-in')}${button('maximize', '适应宽度', 'diagram-fit')}<span class="tool-separator"></span>${button('code-2', '编辑图表源码', 'diagram-source')}${button('x', '关闭图表', 'diagram-close')}</div></div><div id="diagram-viewport" class="diagram-viewport" tabindex="0" aria-label="图表浏览区"><div id="diagram-stage"></div></div></dialog>
  <dialog id="mindmap-dialog" class="mindmap-dialog" aria-labelledby="mindmap-title"><div class="dialog-heading"><h2 id="mindmap-title">章节结构思维导图</h2><div class="diagram-view-controls"><span class="mindmap-stats" id="mindmap-stats"></span><button type="button" class="icon-button" data-mindmap-zoom="out" title="缩小导图" aria-label="缩小导图">${icon('zoom-out')}</button><button type="button" class="small-command mindmap-zoom-reset" data-mindmap-zoom="reset" id="mindmap-zoom-label" title="重置缩放">100%</button><button type="button" class="icon-button" data-mindmap-zoom="in" title="放大导图" aria-label="放大导图">${icon('zoom-in')}</button><span class="tool-separator"></span><button type="button" class="icon-button" data-action="close-mindmap" title="关闭思维导图" aria-label="关闭思维导图">${icon('x')}</button></div></div><div id="mindmap-viewport" class="mindmap-viewport" tabindex="0" aria-label="思维导图浏览区"><div id="mindmap-stage" class="mindmap-stage"></div></div></dialog>
  <dialog id="share-card-dialog" class="share-card-dialog" aria-labelledby="share-card-title"><div class="dialog-heading"><h2 id="share-card-title">生成分享长图卡片</h2><div class="share-card-theme-group" role="group" aria-label="卡片主题"><button type="button" class="small-command share-card-theme-btn active" data-card-theme-option="jade" aria-pressed="true">竹青纸笺</button><button type="button" class="small-command share-card-theme-btn" data-card-theme-option="warm" aria-pressed="false">暖米宣纸</button><button type="button" class="small-command share-card-theme-btn" data-card-theme-option="dark" aria-pressed="false">玄墨夜读</button><span class="tool-separator"></span><button type="button" class="icon-button" data-action="share-card-close" aria-label="关闭分享卡片">${icon('x')}</button></div></div><div class="share-card-viewport"><article class="share-card-sheet" id="share-card-sheet" data-card-theme="jade"><header class="share-card-header"><span class="share-card-doc-title" id="share-card-doc-title"></span><time class="share-card-date" id="share-card-date"></time></header><div class="share-card-body" id="share-card-body"></div><footer class="share-card-footer"><span class="share-card-brand">Inklet 墨点 · 沉浸式读写工作台</span><span class="share-card-wordcount" id="share-card-wordcount"></span></footer></article></div><div class="dialog-footer"><button type="button" class="small-command" data-action="share-card-copy-rich">复制卡片富文本</button><button type="button" class="primary-command" data-action="share-card-download">导出高清 PNG 卡片</button></div></dialog>
  <div class="table-tools" id="table-tools" hidden aria-label="表格操作">${button('rows-3', '下方插入行', 'row-add')}${button('columns-2', '右侧插入列', 'column-add')}${button('trash-2', '删除当前行', 'row-delete')}${button('x', '删除当前列', 'column-delete')}</div>
  <input type="file" id="image-input" accept="image/png,image/jpeg,image/webp,image/gif,image/bmp" multiple hidden>
  <div id="toast" role="status" hidden></div>
`;
createIcons({ icons: iconSet, attrs: { 'stroke-width': 1.7 } });
if (__INKLET_DONATION__) import('./donation.js').then(module => module.mountDonation()).catch(error => console.error('Donation interface unavailable', error));
const startupState = await helloPromise;
const startupSession = startupState.session || null;
const startupDocument = startupSession ? { ...startupSession.info, id: startupSession.documentId, text: startupSession.session.source } : startupState.document || (desktop ? { name: '未命名.md', text: '' } : { name: '写作手记.md', text: sample });
let documentSession = startupSession ? DocumentSession.restore(startupSession.session) : new DocumentSession(startupDocument.text || '');
const startupHighlights = restoreHighlights(documentSession.source, startupDocument.annotations?.marks, !!startupDocument.hash && startupDocument.annotations?.textHash === startupDocument.hash);
if (!startupSession) { documentSession.highlights = startupHighlights.highlights; documentSession.unresolved = startupHighlights.unresolved; }
let settings = { leftTheme: 'white', rightTheme: 'white', backgroundPaletteVersion: 1, interfaceTheme: 'jade', ctrlWheelZoom: true, separateWindows: false, embedImages: false, imageFolderMode: 'inklet', restoreReadingPosition: false, autoCheckUpdate: true, fontSize: 18, readingFont: 'book', headingFont: 'inherit', tableFont: 'sans', quoteFont: 'sans', codeFont: 'mono', lineHeight: 2.05, paragraphGap: 1, readingWidth: 720, readingFullWidth: false, paperTexture: true, opacity: 0.3, source: defaultSourceEnabled, rich: true, sidebar: true, outlineSide: 'left', outlineWrap: true, shortcuts: {}, focus: false, typewriter: false, syncScroll: true, searchResults: false, compress: false, speechVoice: defaultSpeechVoice, speechRate: defaultSpeechRate, speechPitch: defaultSpeechPitch, speechStopMode: 'continuous', speechSkipCode: true, speechProvider: 'edge', speechEndpoint: '', speechModel: 'tts-1', speechCustomVoice: 'alloy', speechApiKey: '' };
settings = { ...settings, ...startupState.settings, typewriter: false };
if (!settings.shortcuts || validateShortcuts(settings.shortcuts)) settings.shortcuts = {};
if (startupState.settings && startupState.settings.backgroundPaletteVersion === undefined) {
  const legacyReading = { gray: 'paper', cyan: 'cyan', ink: 'ink-paper' };
  settings.rightTheme = legacyReading[startupState.settings?.rightTheme] || 'white';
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
let outlineEntries = [];
let outlineItems = [];
let outlineModel = null;
let activeOutlineItem = null;
let outlineFollowFrame = null;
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
const matchesForSource = () => paintedResults.map((match, index) => index === selectedResult ? { ...match, current: true } : match);
const matchesForRich = () => {
  const slice = paintedResults.slice(0, 250).map((match, index) => index === selectedResult ? { ...match, current: true } : match);
  const current = results[selectedResult] || paintedResults[selectedResult];
  return selectedResult >= 250 && current ? [...slice, { ...current, current: true }] : slice;
};
const common = {
  source: documentSession.source, marks: () => documentSession.highlights,
  codeColors: () => settings.codeColors || {},
  undo: () => history('undo'), redo: () => history('redo'), save: () => save(), search: () => toggleSearch(true),
  focus: pane => { activePane = pane; }, selection: setSelection, typewriter: () => settings.typewriter,
  paste: event => pasteImages(event), drop: event => dropFiles(event), scroll: pane => synchronizeScroll(pane),
};
const sourceEditor = new SourceEditor(find('#source-editor'), { ...common, matches: matchesForSource, change: changes => {
  for (const change of [...changes].reverse()) changeDocument(change, 'source');
}, codeColors: () => paneCodeColors(settings.leftTheme, settings.codeColors), dark: () => themes[settings.leftTheme]?.family === 'dark' });
let activeImageTarget = null;
let imageToolsHideTimer = null;
function hideImageTools() {
  clearTimeout(imageToolsHideTimer);
  activeImageTarget = null;
  const bar = find('#image-tools');
  if (bar) bar.hidden = true;
}
function syncImageToolsState() {
  const bar = find('#image-tools');
  if (!bar || !activeImageTarget?.dom?.isConnected) { hideImageTools(); return; }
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
  const rect = activeImageTarget.dom.getBoundingClientRect();
  const paneRect = find('#rich-editor').getBoundingClientRect();
  if (rect.bottom < paneRect.top + 24 || rect.top > paneRect.bottom - 24) {
    bar.hidden = true;
    return;
  }
  bar.hidden = false;
  const top = Math.max(paneRect.top + 8, rect.top + 10);
  const left = Math.min(window.innerWidth - (bar.offsetWidth || 320) - 16, Math.max(16, rect.right - (bar.offsetWidth || 320) - 10));
  bar.style.top = `${Math.round(top)}px`;
  bar.style.left = `${Math.round(left)}px`;
}
function showImageTools(dom, getPos, getAttrs) {
  clearTimeout(imageToolsHideTimer);
  activeImageTarget = { dom, getPos, getAttrs };
  syncImageToolsState();
}
function scheduleHideImageTools(dom, event) {
  const bar = find('#image-tools');
  if (event?.relatedTarget && bar?.contains(event.relatedTarget)) return;
  clearTimeout(imageToolsHideTimer);
  imageToolsHideTimer = setTimeout(() => {
    if (activeImageTarget?.dom === dom) hideImageTools();
  }, 160);
}
const richEditor = new RichEditor(find('#rich-editor'), { ...common, matches: matchesForRich, sourceText: () => documentSession.source,
  codeColors: () => paneCodeColors(settings.rightTheme, settings.codeColors),
  diagramTheme: () => themes[settings.rightTheme]?.family === 'dark' ? 'dark' : 'neutral',
  parsed: updateWordCount,
  navigate: reveal,
  diagram: (code, edit) => openDiagramPreview(code, edit).catch(showError),
  change: change => changeDocument(change, 'rich'), edit: openCodeDialog, asset: assetUrl,
  image: (path, alt) => openImagePreview(path, alt).catch(showError),
  imageSource: (path, alt) => openImageSource(path, alt).catch(showError),
  imageHover: (dom, getPos, getAttrs) => showImageTools(dom, getPos, getAttrs),
  imageLeave: (dom, event) => scheduleHideImageTools(dom, event),
  imageDestroy: dom => { if (activeImageTarget?.dom === dom) hideImageTools(); },
  imageError: (path, image) => { if (desktop && image.isConnected && !/^(?:https?:|data:|\/\/)/i.test(path)) find('#image-access').hidden = false; },
  imageLoaded: () => { if (!find('#rich-editor .image-missing')) find('#image-access').hidden = true; },
  codeCopy: codeText => { window.__lastCopiedCode = codeText; toast('代码已复制到剪贴板'); },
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
for (const element of [sourceEditor.view.scrollDOM, richEditor.container]) {
  for (const type of ['wheel', 'pointerdown', 'touchstart', 'keydown']) element.addEventListener(type, () => {
    readingRestoreRequest++; readingTracker.suspended = false; readingTracker.intent();
  }, { passive: true });
}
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
    const range = !anchor.edge && richEditor.parsed.ranges.find(item => item.from === anchor.from);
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

const speechController = new SpeechController({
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
});

function toggleReadAloud() {
  if (speechController.active) {
    speechController.stop();
    return;
  }
  richEditor.flush();
  if (hasSelectedText() && selection.to > selection.from) {
    const selectedText = documentSession.source.slice(selection.from, selection.to);
    const range = richEditor.parsed?.ranges?.find(r => selection.from >= r.from && selection.from <= r.to);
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
  const range = richEditor.parsed?.ranges?.find(r => selection.from >= r.from && selection.from <= r.to);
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
  createIcons({ icons: iconSet });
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
let shareCardTheme = 'jade';

function formatInlineRichFragment(text) {
  let s = escapeMindmapXml(text);
  s = s.replace(/`([^`\n]+)`/g, '<code style="background:#e8f0ec;color:#1d5c47;padding:2px 5px;border-radius:4px;font-family:Consolas,monospace;font-size:0.9em;">$1</code>');
  s = s.replace(/\*\*([^*\n]+)\*\*/g, '<strong style="font-weight:700;color:#183a2f;">$1</strong>');
  s = s.replace(/\*([^*\n]+)\*/g, '<em style="font-style:italic;">$1</em>');
  s = s.replace(/~~([^~\n]+)~~/g, '<del style="color:#74817d;">$1</del>');
  s = s.replace(/==([^=\n]+)==/g, '<mark style="background:#fef08a;color:#1e293b;padding:1px 4px;border-radius:3px;">$1</mark>');
  s = s.replace(/\^([^^\s\n]+)\^/g, '<sup style="font-size:0.76em;">$1</sup>');
  s = s.replace(/~([^~\s\n]+)~/g, '<sub style="font-size:0.76em;">$1</sub>');
  s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, '<a href="$2" style="color:#286d5a;text-decoration:underline;">$1</a>');
  return s;
}

function buildInlineRichHtml(markdownInput) {
  const raw = String(markdownInput || documentSession.source || '').trim();
  const lines = raw.split(/\r?\n/);
  const blocks = [];
  let inCode = false;
  let codeLines = [];
  for (const line of lines) {
    if (line.trimStart().startsWith('```')) {
      if (inCode) {
        blocks.push(`<pre style="margin:14px 0;padding:12px 14px;background:#1e293b;color:#f8fafc;border-radius:8px;font-family:Consolas,monospace;font-size:13.5px;line-height:1.6;overflow-x:auto;"><code>${escapeMindmapXml(codeLines.join('\n'))}</code></pre>`);
        codeLines = [];
        inCode = false;
      } else {
        inCode = true;
      }
      continue;
    }
    if (inCode) {
      codeLines.push(line);
      continue;
    }
    const trimmed = line.trim();
    if (!trimmed) continue;
    const hMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
    if (hMatch) {
      const level = hMatch[1].length;
      const sizes = { 1: '22px', 2: '19px', 3: '17px', 4: '15.5px' };
      blocks.push(`<h${level} style="color:#1b4d3e;font-weight:700;font-size:${sizes[level]};margin:18px 0 10px;line-height:1.4;border-left:4px solid #286d5a;padding-left:10px;">${formatInlineRichFragment(hMatch[2])}</h${level}>`);
      continue;
    }
    if (trimmed.startsWith('>')) {
      const quoteBody = trimmed.replace(/^>\s*/, '');
      const calloutMatch = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(.*)$/i.exec(quoteBody);
      if (calloutMatch) {
        const kind = calloutMatch[1].toUpperCase();
        const title = calloutMatch[2] || kind;
        blocks.push(`<blockquote data-rich-callout="${kind.toLowerCase()}" style="margin:12px 0;padding:10px 14px;border-left:4px solid #286d5a;background:#eef6f2;border-radius:7px;color:#1b4d3e;font-weight:600;">${formatInlineRichFragment(title)}</blockquote>`);
      } else {
        blocks.push(`<blockquote style="margin:12px 0;padding:10px 14px;border-left:3.5px solid #286d5a;background:#f2f7f4;border-radius:6px;color:#3d524c;">${formatInlineRichFragment(quoteBody)}</blockquote>`);
      }
      continue;
    }
    const taskMatch = /^[-*+]\s+\[([ xX])\]\s+(.+)$/.exec(trimmed);
    if (taskMatch) {
      const checked = taskMatch[1].toLowerCase() === 'x';
      blocks.push(`<p style="margin:6px 0;line-height:1.8;"><span style="display:inline-block;margin-right:6px;color:#286d5a;font-weight:700;">${checked ? '☑' : '☐'}</span>${formatInlineRichFragment(taskMatch[2])}</p>`);
      continue;
    }
    const listMatch = /^[-*+]\s+(.+)$/.exec(trimmed);
    if (listMatch) {
      blocks.push(`<p style="margin:6px 0;padding-left:14px;line-height:1.8;">• ${formatInlineRichFragment(listMatch[1])}</p>`);
      continue;
    }
    blocks.push(`<p style="margin:10px 0;line-height:1.85;color:#243330;">${formatInlineRichFragment(trimmed)}</p>`);
  }
  if (inCode && codeLines.length) {
    blocks.push(`<pre style="margin:14px 0;padding:12px 14px;background:#1e293b;color:#f8fafc;border-radius:8px;font-family:Consolas,monospace;font-size:13.5px;line-height:1.6;"><code>${escapeMindmapXml(codeLines.join('\n'))}</code></pre>`);
  }
  return `<section class="inklet-rich-copy" style="font-family:'Literata','Noto Serif SC','Microsoft YaHei',serif;color:#243330;line-height:1.85;font-size:16px;">${blocks.join('')}</section>`;
}

async function copyMarkdownAsRichText(markdownInput) {
  const raw = String(markdownInput || documentSession.source || '').trim();
  const html = buildInlineRichHtml(raw);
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

function renderShareCardPreview() {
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
  find('#share-card-body').innerHTML = buildInlineRichHtml(shareCardMarkdown);
  const charCount = String(shareCardMarkdown || '').replace(/\s+/g, '').length;
  find('#share-card-wordcount').textContent = `精选摘录 · ${charCount} 字`;
}

function openShareCardDialog(markdownInput) {
  const selectedMd = String(markdownInput || '').trim();
  shareCardMarkdown = selectedMd || documentSession.source.trim().slice(0, 800);
  renderShareCardPreview();
  const exportDialog = find('#export-dialog');
  if (exportDialog?.open) exportDialog.close();
  const dialog = find('#share-card-dialog');
  if (!dialog.open) dialog.showModal();
}

function exportShareCardPng() {
  const palettes = {
    jade: { bg: '#f4f8f5', card: '#ffffff', border: '#cde0d6', title: '#1b4d3e', text: '#243330', muted: '#647870', accent: '#286d5a' },
    warm: { bg: '#f8f3e8', card: '#fffdf8', border: '#e5d8c3', title: '#5c3d1e', text: '#362b1e', muted: '#85725c', accent: '#9a6324' },
    dark: { bg: '#131a18', card: '#1c2623', border: '#2e403b', title: '#8ce0c3', text: '#e2ece9', muted: '#8fa39d', accent: '#48b893' },
  };
  const pal = palettes[shareCardTheme] || palettes.jade;
  const plainLines = String(shareCardMarkdown || '').replace(/^#{1,6}\s+/gm, '').replace(/[*_~`=]/g, '').split(/\r?\n/).filter(Boolean);
  const wrappedLines = [];
  for (const paragraph of plainLines) {
    for (let i = 0; i < paragraph.length; i += 28) {
      wrappedLines.push(paragraph.slice(i, i + 28));
    }
  }
  const visibleLines = wrappedLines.slice(0, 22);
  const scale = 2;
  const width = 680;
  const height = Math.max(360, 180 + visibleLines.length * 32);
  const canvas = document.createElement('canvas');
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  ctx.fillStyle = pal.bg;
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = pal.card;
  ctx.strokeStyle = pal.border;
  ctx.lineWidth = 1.5;
  ctx.fillRect(28, 28, width - 56, height - 56);
  ctx.strokeRect(28, 28, width - 56, height - 56);
  ctx.fillStyle = pal.accent;
  ctx.fillRect(28, 28, 6, height - 56);
  ctx.fillStyle = pal.title;
  ctx.font = 'bold 20px "Microsoft YaHei", sans-serif';
  ctx.fillText((documentInfo.name || '未命名手稿').replace(/\.md$/i, ''), 56, 72);
  ctx.fillStyle = pal.text;
  ctx.font = '15px "Microsoft YaHei", serif';
  visibleLines.forEach((ln, idx) => {
    ctx.fillText(ln, 56, 118 + idx * 30);
  });
  ctx.fillStyle = pal.muted;
  ctx.font = '12px "Microsoft YaHei", sans-serif';
  ctx.fillText('Inklet 墨点 · 沉浸式读写工作台', 56, height - 48);
  const dataUrl = canvas.toDataURL('image/png');
  window.__lastExportedCardDataUrl = dataUrl;
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = `${(documentInfo.name || '手稿').replace(/\.md$/i, '')}-分享卡片.png`;
  link.click();
  toast('已导出高清 PNG 分享卡片');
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
    clearTimeout(searchTimer); clearTimeout(outlineTimer); clearTimeout(externalTimer); clearTimeout(window.selectionTimer); clearTimeout(statusTimer);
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
    richEditor.reveal(selection.from, selection.to, true, false);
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
function updateWordCount(doc) {
  const counts = wordStatistics(doc);
  find('#word-count').textContent = counts.total.toLocaleString() + ' 字';
  find('#word-count').title = `汉字 ${counts.han.toLocaleString()} · 字母 ${counts.letters.toLocaleString()} · 数字 ${counts.numbers.toLocaleString()}`;
}
function updateStatus() {
  find('#file-name').textContent = documentInfo.name;
  find('#sidebar-file').textContent = documentInfo.name;
  find('#dirty-dot').hidden = !dirty();
  const recoveryLabels = { pending: '正在保护输入...', writing: '正在写入恢复日志...', protected: '恢复副本已落盘', error: '恢复保护失败' };
  find('#save-state').textContent = saving ? '正在保存...' : dirty() ? '未保存' + (desktop ? ' · ' + (recoveryLabels[recoveryState] || '等待恢复保护') : '') : documentInfo.path ? '已保存到本地' : '本地草稿';
  find('#save-state').dataset.recovery = recoveryState;
  find('#selection-count').textContent = selection.to > selection.from ? '选中 ' + (selection.to - selection.from) : '';
  const line = sourceEditor.view.state.doc.lineAt(Math.min(selection.from, sourceEditor.view.state.doc.length));
  find('#line-info').textContent = `Ln ${line.number}, Col ${Math.max(1, selection.from - line.from + 1)}`;
  find('[data-action="undo"]').disabled = !documentSession.past.length;
  find('[data-action="redo"]').disabled = !documentSession.future.length;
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
function changed() {
  updateStatus();
  clearTimeout(outlineTimer);
  outlineTimer = setTimeout(updateNavigation, 180);
  if (!find('#search-panel').hidden && find('#search-input').value) scheduleSearch(true);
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
    richEditor.load(documentSession.source);
    if (activePane === 'source') { sourceEditor.reveal(nextPos); sourceEditor.focus(); }
    else { richEditor.reveal(nextPos); richEditor.focus(); }
    setSelection(nextPos, nextPos);
    return;
  }
  changeDocument({ from, to, insert: '' }, 'command');
  selection = { from, to: from };
  richEditor.load(documentSession.source);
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
  const activeMark = documentSession.highlights.find(m => m.from < selection.to && m.to > selection.from);
  for (const swatch of toolbar.querySelectorAll('.color-swatch[data-color]')) {
    const isMatched = activeMark?.color === swatch.dataset.color;
    swatch.classList.toggle('active', isMatched);
    swatch.setAttribute('aria-pressed', String(isMatched));
  }
}

function changeDocument(change, origin) {
  if (!documentSession.replace(change)) return;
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
  richEditor.load(documentSession.source);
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
      const anchor = activePane === 'source' ? sourceEditor.anchor : richEditor.anchor;
      updateSelectionToolsState();
      toolbar.hidden = false;
      const width = toolbar.offsetWidth;
      toolbar.style.left = Math.max(8, Math.min(window.innerWidth - width - 8, anchor.left - 30)) + 'px';
      toolbar.style.top = Math.max(72, anchor.top - 52) + 'px';
    } catch { toolbar.hidden = true; }
  }, 130);
  const table = document.getSelection()?.anchorNode?.parentElement?.closest('table');
  find('#table-tools').hidden = !(activePane === 'rich' && table);
}
function paint(color) {
  if (!documentSession.paint(selection.from, selection.to, color, settings.opacity)) return;
  sourceEditor.refresh(); richEditor.refresh(); changed();
  updateSelectionToolsState();
  find('#selection-tools').hidden = true;
}
let collapsedOutlineFroms = new Set();
let outlineFilterQuery = '';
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
}
function updateNavigation() {
  const outline = find('#outline');
  outline.replaceChildren();
  const headings = outlineOf(richEditor.parsed);
  outlineEntries = headings;
  outlineItems = [];
  outlineModel = richEditor.parsed;
  activeOutlineItem = null;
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
    item.title = heading.text;
    if (hasChildren) {
      hasFoldToggles = true;
      item.classList.add('has-children');
      const fold = document.createElement('span');
      fold.className = 'outline-fold-toggle';
      fold.dataset.outlineToggle = String(heading.from);
      fold.setAttribute('role', 'button');
      fold.setAttribute('aria-label', '展开或收起子章节');
      fold.setAttribute('aria-expanded', String(!collapsedOutlineFroms.has(heading.from)));
      fold.innerHTML = icon('chevron-down');
      fold.addEventListener('pointerdown', event => { event.stopPropagation(); event.preventDefault(); });
      fold.addEventListener('click', event => {
        event.stopPropagation(); event.preventDefault();
        if (collapsedOutlineFroms.has(heading.from)) collapsedOutlineFroms.delete(heading.from);
        else collapsedOutlineFroms.add(heading.from);
        applyOutlineVisibility();
      });
      item.prepend(fold);
    }
    const intent = headingIntent(headings, index);
    item.addEventListener('pointerdown', event => {
      if (event.button !== 0 || event.target.closest('.outline-fold-toggle')) return;
      event.preventDefault();
      richEditor.navigateHeading(intent);
    });
    item.addEventListener('click', event => { if (event.detail === 0 && !event.target.closest('.outline-fold-toggle')) richEditor.navigateHeading(intent); });
    outline.appendChild(item);
    outlineItems.push(item);
  }
  if (hasFoldToggles) createIcons({ icons: iconSet, attrs: { 'stroke-width': 1.7 } });
  applyOutlineVisibility();
  const marks = find('#marks-list');
  marks.replaceChildren();
  find('#mark-count').textContent = documentSession.highlights.length;
  for (const mark of documentSession.highlights) {
    const item = document.createElement('button');
    item.className = 'mark-item';
    item.style.borderLeftColor = highlightColors[mark.color];
    item.textContent = documentSession.source.slice(mark.from, mark.to).slice(0, 120);
    item.addEventListener('click', () => reveal(mark.from, mark.to));
    marks.appendChild(item);
  }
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

function followOutline() {
  if (navigationTab !== 'outline' || !settings.sidebar || settings.focus || workspaceBusy || !outlineEntries.length || outlineModel !== richEditor.parsed) return;
  const pane = settings.rich ? 'rich' : settings.source ? 'source' : null;
  if (!pane) return;
  const container = pane === 'rich' ? richEditor.container : sourceEditor.view.scrollDOM;
  if (!container.clientHeight || !find('#outline').clientHeight) return;
  let position;
  if (scrollSync?.navigating && scrollSync.anchor) position = scrollSync.anchor.text ?? scrollSync.anchor.from ?? 0;
  else if (container.scrollTop > 0 && container.scrollTop + container.clientHeight >= container.scrollHeight - 2) position = documentSession.source.length;
  else if (pane === 'source') position = sourceEditor.topPosition;
  else {
    const range = richEditor.parsed.ranges[scrollSync.richIndex(container.getBoundingClientRect().top + 32)];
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
  if (activeOutlineItem !== item) {
    activeOutlineItem?.removeAttribute('aria-current');
    activeOutlineItem = item;
    item.setAttribute('aria-current', 'location');
  }
  const outline = find('#outline');
  const bounds = outline.getBoundingClientRect();
  const target = item.getBoundingClientRect();
  if (target.top < bounds.top + 8 || target.bottom > bounds.bottom - 8) outline.scrollTop += target.top - bounds.top - outline.clientHeight * .35;
}
function reveal(from, to = from) {
  readingRestoreRequest++;
  if (readingTracker) { readingTracker.suspended = false; readingTracker.intent(); }
  richEditor.flush();
  if (settings.source) sourceEditor.reveal(from, to, false);
  if (settings.rich) richEditor.reveal(from, to, true, false);
  scrollSync?.navigate(from);
  readingTracker?.moved();
  scheduleOutlineFollow();
}
function synchronizeScroll(pane) {
  scrollSync?.scroll(pane);
  readingTracker?.moved();
  if (pane === 'rich' || !settings.rich) scheduleOutlineFollow();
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
window.addEventListener('resize', () => applySidebarWidth(sidebarDrag ? sidebarDrag.next ?? sidebarDrag.width : settings.sidebarWidth));
function applySettings(persist = true) {
  if (!interfaceThemes[settings.interfaceTheme]) settings.interfaceTheme = 'jade';
  const shell = interfaceThemes[settings.interfaceTheme];
  document.documentElement.dataset.interfaceTheme = settings.interfaceTheme;
  document.documentElement.dataset.uiMode = shell.family === 'dark' ? 'dark' : 'light';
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
  find('.source-pane').hidden = !settings.source;
  find('.rich-pane').hidden = !settings.rich;
  find('#splitter').hidden = !(settings.source && settings.rich);
  find('#workspace').classList.toggle('one-pane', !(settings.source && settings.rich));
  find('#empty-workspace').hidden = settings.source || settings.rich;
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
  find('#compress-input').checked = settings.compress;
  find('#embed-images-input').checked = settings.embedImages === true;
  settings.imageFolderMode = ['inklet', 'assets', 'doc-assets'].includes(settings.imageFolderMode) ? settings.imageFolderMode : 'inklet';
  if (find('#image-folder-input')) find('#image-folder-input').value = settings.imageFolderMode;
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
  sourceEditor.refresh(); richEditor.refresh();
  if (settings.source) sourceEditor.view?.requestMeasure?.();
  for (const item of richEditor.tables.entries.values()) {
    if (item.active && item.tableView && item.dom.isConnected) richEditor.tables.fitColumns(item);
  }
  renderSearchResults();
  scrollSync?.refresh();
  scheduleOutlineFollow();
  try {
    localStorage.setItem('inklet:boot-settings', JSON.stringify({
      source: settings.source,
      rich: settings.rich,
      sidebar: settings.sidebar,
      outlineSide: settings.outlineSide,
      interfaceTheme: settings.interfaceTheme,
      leftTheme: settings.leftTheme,
      rightTheme: settings.rightTheme,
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
  sourceEditor.setText(documentSession.source);
  richEditor.load(documentSession.source);
  results = []; paintedResults = []; totalResults = 0; resultsRevision = -1; selectedResult = -1; searchCursor = null; pendingSearchStep = 0; searchId++;
  searchWorker?.postMessage({ type: 'document', source: documentSession.source, revision: documentSession.revision });
  find('#selection-tools').hidden = true;
  sourceEditor.view.scrollDOM.scrollTop = 0;
  find('#rich-editor').scrollTop = 0;
  updateStatus(); updateNavigation();
  if (!find('#search-panel').hidden) scheduleSearch();
  if (restored) recoveryWriter?.schedule();
  if (data.historyWarning) toast(data.historyWarning, true);
  await initializeReadingPosition(!restored);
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
  const pane = settings.rich ? 'rich' : 'source';
  const anchor = (settings.rich || settings.source) && previous.length ? scrollSync.capture(pane) : null;
  const change = minimalChange(previous, data.text);
  const map = position => position <= change.from ? position : position >= change.to ? position + change.insert.length - (change.to - change.from) : change.from;
  const marks = serializeHighlights(previous, documentSession.highlights);
  const restored = restoreHighlights(data.text, marks);
  await loadDocument(data);
  if (!data.annotations) { documentSession.highlights = restored.highlights; documentSession.unresolved = restored.unresolved; }
  selection = { from: map(previousSelection.from), to: map(previousSelection.to) };
  sourceEditor.reveal(selection.from, selection.to, false);
  richEditor.refresh();
  if (anchor) {
    const mapped = { ...anchor, from: map(anchor.from || 0), ...(anchor.text === undefined ? {} : { text: map(anchor.text) }) };
    scrollSync.apply('source', mapped); scrollSync.apply('rich', mapped);
  }
  const accepted = await call('acceptExternal', { path: data.path, stamp: data.stamp });
  if (data.path !== documentInfo.path) return;
  if (!accepted) { showExternalChange('磁盘版本确认失败，当前内容已保留，可另存后重试。'); return; }
  readOnlyRecovery = null;
  updateStatus(); updateNavigation();
  toast('已同步磁盘修改');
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
async function showOpenHistory() {
  const list = find('#history-list');
  list.replaceChildren();
  list.textContent = '正在读取...';
  find('#history-count').textContent = '';
  find('#history-dialog').showModal();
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

function resizeDiagramPreview() {
  if (!find('#diagram-dialog').open) return;
  const viewport = find('#diagram-viewport');
  const width = diagramSize?.width || Math.max(180, viewport.clientWidth - 40);
  find('#diagram-stage').style.width = Math.round(width * diagramZoom) + 'px';
  find('#diagram-stage').style.height = diagramSize ? Math.round(diagramSize.height * diagramZoom) + 'px' : '';
  find('#diagram-zoom').textContent = Math.round(diagramZoom * 100) + '%';
  find('[data-action="diagram-zoom-out"]').disabled = diagramZoom <= .25;
  find('[data-action="diagram-zoom-in"]').disabled = diagramZoom >= 4;
}

async function openDiagramPreview(code, edit) {
  const request = ++diagramRequest;
  diagramZoom = .8; diagramEdit = edit; diagramSize = null;
  find('#diagram-title').textContent = '图表';
  find('[data-action="diagram-source"]').hidden = !edit;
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
async function openImagePreview(path, alt) {
  const request = ++diagramRequest;
  diagramZoom = .8; diagramSize = null;
  const svg = /\.svg(?:[?#]|$)|^data:image\/svg\+xml/i.test(path);
  diagramEdit = svg ? () => openImageSource(path, alt).catch(showError) : null;
  find('[data-action="diagram-source"]').hidden = !diagramEdit;
  find('#diagram-title').textContent = alt || '图片';
  find('#diagram-stage').textContent = '正在准备图片...';
  if (!find('#diagram-dialog').open) find('#diagram-dialog').showModal();
  const image = new Image(); image.alt = alt || '图片'; image.src = assetUrl(path);
  try { await image.decode(); }
  catch { if (request === diagramRequest) find('#diagram-stage').textContent = '图片无法显示，请检查文件路径和格式。'; return; }
  if (request !== diagramRequest || !find('#diagram-dialog').open) return;
  diagramSize = { width: image.naturalWidth, height: image.naturalHeight };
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
    const start = documentSession.source.lastIndexOf('\n', selection.from - 1) + 1;
    const endIndex = documentSession.source.indexOf('\n', selection.to);
    const end = endIndex < 0 ? documentSession.source.length : endIndex;
    const currentLines = documentSession.source.slice(start, end).trim();
    const body = currentLines ? currentLines.split('\n').map(line => '> ' + line.replace(/^>\s*/, '')).join('\n') : '> 请输入提示内容';
    const replacement = `> [!${tag}]\n${body}`;
    changeDocument({ from: start, to: end, insert: replacement }, 'command');
    richEditor.flush();
    return;
  }
  if (action.endsWith('-add') || action.endsWith('-delete')) toast('请先将光标放入表格。');
}
function reloadDocumentImages() {
  find('#image-access').hidden = true;
  for (const image of find('#rich-editor').querySelectorAll('img[data-image-source]')) {
    const url = assetUrl(image.dataset.imageSource);
    image.src = url && !url.startsWith('data:') ? url + (url.includes('?') ? '&' : '?') + 'reload=' + Date.now() : url;
  }
}
async function importImages(files) {
  if (incomingTransfer || detaching || draggingFile || workspaceBusy || closingWorkspace || imageImportBusy) return;
  imageImportBusy = true;
  try {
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
      const inserted = imageInsertion(documentSession.source, selection.from, selection.to, { src: result.path, alt: file.name || '图片' });
      if (inserted.change) changeDocument(inserted.change, 'command');
      richEditor.flush();
      selection = { from: inserted.cursor, to: inserted.cursor };
      if (activePane === 'source') { sourceEditor.reveal(inserted.cursor); sourceEditor.focus(); }
      else { richEditor.reveal(inserted.cursor); richEditor.focus(); }
    }
  }
  } finally { imageImportBusy = false; resumeDocumentSwitch(); }
}
function pasteImages(event) {
  const files = [...(event.clipboardData?.files || [])].filter(file => file.type.startsWith('image/'));
  if (!files.length) return false;
  event.preventDefault(); importImages(files).catch(showError); return true;
}
function dropFiles(event) {
  const files = [...(event.dataTransfer?.files || [])];
  if (!files.length) return false;
  event.preventDefault();
  const images = files.filter(file => file.type.startsWith('image/'));
  if (images.length) importImages(images).catch(showError);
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
function runSearchWorkerNow() {
  if (searchTimer) { clearTimeout(searchTimer); searchTimer = null; }
  reportSearchState();
  ensureSearchWorker().postMessage({ type: 'search', id: searchId, revision: documentSession.revision, query: find('#search-input').value, options: { sensitive: find('#case-toggle').getAttribute('aria-pressed') === 'true' } });
}
function scheduleSearch(preserveSelection = false) {
  const keep = preserveSelection === true;
  clearTimeout(searchTimer); searchTimer = null; searchId++;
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
  changeDocument({ ...match, insert: find('#replace-input').value }, 'command');
}
async function replaceAll() {
  if (!results.length || resultsRevision !== documentSession.revision) return;
  if (totalResults > results.length) { toast('匹配数量超过 5000，请缩小查找范围后替换。', true); return; }
  const replacement = find('#replace-input').value;
  const count = results.length;
  const previous = documentSession.source;
  if (documentSession.replaceBatch(results.map(match => ({ ...match, insert: replacement })))) {
    sourceEditor.replace(minimalChange(previous, documentSession.source));
    richEditor.load(documentSession.source);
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
async function action(name) {
  if (embeddingSave) return;
  if (incomingTransfer || detaching || draggingFile) return;
  if (name === 'cancel-workspace-close') { workspaceCloseDialog.close(); return; }
  if (workspaceBusy || closingWorkspace) return;
  if (name === 'heading-menu-toggle') { toggleToolbarMenu('#heading-menu', '[data-action="heading-menu-toggle"]'); return; }
  if (name === 'insert-menu-toggle') { toggleToolbarMenu('#insert-menu', '[data-action="insert-menu-toggle"]'); return; }
  closeToolbarMenus();
  if (name === 'reading-start' || name === 'reading-return') {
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
  if (name === 'open-share-card') { openShareCardDialog(documentSession.source.slice(Math.min(selection.from, selection.to), Math.max(selection.from, selection.to))); return; }
  if (name === 'share-card-close') { find('#share-card-dialog').close(); return; }
  if (name === 'share-card-copy-rich') { await copyMarkdownAsRichText(shareCardMarkdown); return; }
  if (name === 'share-card-download') { exportShareCardPng(); return; }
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
  if (name === 'image') { find('#image-input').click(); return; }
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
  if (event.target.closest('.toolbar,.selection-tools,.table-tools')) event.preventDefault();
  if (!event.target.closest('.selection-tools')) find('#selection-tools').hidden = true;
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
find('#image-tools').addEventListener('pointerenter', () => clearTimeout(imageToolsHideTimer));
find('#image-tools').addEventListener('pointerleave', event => {
  if (activeImageTarget?.dom && event.relatedTarget === activeImageTarget.dom) return;
  scheduleHideImageTools(activeImageTarget?.dom, event);
});
find('#rich-editor').addEventListener('scroll', () => {
  if (activeImageTarget && !find('#image-tools').hidden) syncImageToolsState();
  find('#footnote-popover').hidden = true;
}, { passive: true });
let footnoteHideTimer = null;
find('#rich-editor').addEventListener('mouseover', event => {
  const refBadge = event.target.closest('[data-footnote-ref]');
  if (!refBadge) return;
  clearTimeout(footnoteHideTimer);
  const id = refBadge.dataset.footnoteRef;
  const def = richEditor.getFootnoteDefinition(id);
  const pop = find('#footnote-popover');
  find('#footnote-popover-badge').textContent = `[${id}]`;
  find('#footnote-popover-body').textContent = def?.contentText || `未找到脚注 [^${id}] 的定义段落`;
  pop.hidden = false;
  const rect = refBadge.getBoundingClientRect();
  const popWidth = Math.min(340, window.innerWidth - 24);
  const left = Math.min(window.innerWidth - popWidth - 12, Math.max(12, rect.left - 16));
  const top = rect.bottom + 8 + (pop.offsetHeight || 72) < window.innerHeight - 12
    ? rect.bottom + 6
    : Math.max(12, rect.top - (pop.offsetHeight || 72) - 6);
  pop.style.left = `${Math.round(left)}px`;
  pop.style.top = `${Math.round(top)}px`;
});
find('#rich-editor').addEventListener('mouseout', event => {
  const refBadge = event.target.closest('[data-footnote-ref]');
  if (!refBadge) return;
  clearTimeout(footnoteHideTimer);
  footnoteHideTimer = setTimeout(() => {
    find('#footnote-popover').hidden = true;
  }, 140);
});
document.addEventListener('click', event => {
  if (!event.target.closest('.toolbar-dropdown-group')) closeToolbarMenus();
  const fnRefBadge = event.target.closest('[data-footnote-ref]');
  if (fnRefBadge) {
    event.preventDefault();
    const id = fnRefBadge.dataset.footnoteRef;
    find('#footnote-popover').hidden = true;
    const defBadge = find(`#rich-editor [data-footnote-backref="${CSS.escape(id)}"]`);
    const defEl = find(`#rich-editor [data-footnote-def="${CSS.escape(id)}"]`) || defBadge;
    if (defEl) defEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    if (defBadge) {
      defBadge.dataset.footnoteFlash = 'true';
      setTimeout(() => { delete defBadge.dataset.footnoteFlash; }, 1200);
    }
    return;
  }
  const fnBackBadge = event.target.closest('[data-footnote-backref]');
  if (fnBackBadge) {
    event.preventDefault();
    const id = fnBackBadge.dataset.footnoteBackref;
    const refEl = find(`#rich-editor [data-footnote-ref="${CSS.escape(id)}"]`);
    if (refEl) {
      refEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      refEl.dataset.footnoteFlash = 'true';
      setTimeout(() => { delete refEl.dataset.footnoteFlash; }, 1200);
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
    if (act === 'zoom' && attrs.src) {
      openImagePreview(attrs.src, attrs.alt || '图片').catch(showError);
    } else if (act === 'copy' && attrs.src) {
      const md = `![${attrs.alt || '图片'}](${attrs.src}${attrs.title ? ` "${attrs.title}"` : ''})`;
      navigator.clipboard?.writeText(md).catch(() => {});
      toast('已复制图片 Markdown');
    }
    return;
  }
  const slashBtn = event.target.closest('[data-slash-command]');
  if (slashBtn) {
    event.preventDefault();
    executeSlashCommand(slashBtn.dataset.slashCommand);
    return;
  }
  if (!event.target.closest('#slash-menu')) closeSlashMenu();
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
      openShareCardDialog(rawMd);
    } else if (selAct === 'link') {
      find('#selection-tools').hidden = true;
      action('link').catch(showError);
    } else {
      format(selAct);
    }
    return;
  }
  if (performance.now() < suppressWorkspaceClickUntil && event.target.closest('[data-document-open]')) { event.preventDefault(); return; }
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
  const actionButton = event.target.closest('[data-action]');
  if (actionButton) action(actionButton.dataset.action).catch(showError);
  const color = event.target.closest('[data-color]');
  if (color) paint(color.dataset.color);
  const theme = event.target.closest('[data-theme]');
  if (theme) { settings[theme.dataset.themeSide] = theme.dataset.theme; applySettings(); }
  const tab = event.target.closest('[data-tab]');
  if (tab) {
    setNavigationTab(tab.dataset.tab);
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
    renderShareCardPreview();
    return;
  }
});
find('#image-input').addEventListener('change', async event => { try { await importImages([...event.target.files]); } catch (error) { showError(error); } event.target.value = ''; });
find('#diagram-dialog').addEventListener('close', () => { diagramRequest++; diagramEdit = null; diagramSize = null; find('#diagram-stage').replaceChildren(); });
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
function resetExportConfirmation() {
  exportImageConfirmation = null;
  find('#export-status').textContent = '';
  find('#export-submit').textContent = '导出';
}
find('#export-dialog').addEventListener('close', () => { exportController?.abort(); resetExportConfirmation(); });
find('#export-format').addEventListener('change', resetExportConfirmation);
find('#export-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (exportController) return;
  exportController = new AbortController();
  const controller = exportController;
  const format = find('#export-format').value;
  const text = documentSession.source;
  const name = documentInfo.name;
  const path = documentInfo.path;
  const confirmed = exportImageConfirmation?.source === text && exportImageConfirmation.path === path && exportImageConfirmation.format === format;
  find('#export-submit').disabled = true;
  find('#export-format').disabled = true;
  find('#export-status').textContent = '正在准备完整文档...';
  try {
    await recoveryWriter?.flush().catch(() => {});
    const { prepareExport, createWord, captureReadingTypography } = await import('./export-document.js');
    const typography = format === 'docx' ? await captureReadingTypography(richEditor.view.dom) : undefined;
    const snapshot = await prepareExport(text, {
      title: name.replace(/\.(md|markdown|txt)$/i, ''), colors: settings.codeColors || {},
      typography,
      allowMissingImages: confirmed ? new Set(exportImageConfirmation.issues.map(issue => issue.path)) : false,
      signal: controller.signal, readAsset: path => call('readAsset', { path }),
      onProgress: (current, total) => { find('#export-status').textContent = `正在生成图片与图表 ${current}/${total}`; },
    });
    controller.signal.throwIfAborted();
    find('#export-status').textContent = '正在生成 ' + format.toUpperCase() + '...';
    const payload = format === 'docx' ? { format, name, data: await createWord(snapshot) } : { format, name, html: snapshot.html };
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
find('#case-toggle').addEventListener('click', event => { const target = event.currentTarget; target.setAttribute('aria-pressed', String(target.getAttribute('aria-pressed') !== 'true')); scheduleSearch(); });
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
    if (!find('#selection-tools').hidden) find('#selection-tools').hidden = true;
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
  const formInput = event.target.closest('input, textarea, select');
  if (formInput) return;
  const command = commandFromEvent(event, settings.shortcuts || {});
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
    richEditor.reveal(selection.from, selection.to, true, false);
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
  load: async text => { await loadDocument({ text, name: 'test.md' }); setNavigationTab('outline'); },
  add: data => addOpenedDocuments(data),
  switch: id => switchDocument(id),
  close: ids => closeDocuments(ids),
  get workspace() { return workspace; },
  get source() { return documentSession.source; },
  get marks() { return documentSession.highlights; },
  get sourceEditor() { return sourceEditor; },
  get richEditor() { return richEditor; },
  get revision() { return documentSession.revision; },
  triggerUpdate: (manifest, autoPopup = true) => window.dispatchEvent(new CustomEvent('inklet:updateAvailable', { detail: { hasUpdate: true, autoPopup, manifest } })),
  select: (from, to, pane = 'source') => { activePane = pane; if (pane === 'source') { sourceEditor.reveal(from, to); sourceEditor.focus(); } else { richEditor.reveal(from, to); richEditor.focus(); } setSelection(from, to); },
};