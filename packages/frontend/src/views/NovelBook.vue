<template>
  <div v-loading="loading" class="book-page">
    <el-button text class="back" @click="backToShelf">← 返回书架</el-button>

    <el-result v-if="!loading && !book" icon="warning" title="书籍不存在" sub-title="它可能已从书架移除">
      <template #extra>
        <el-button type="primary" @click="backToShelf">返回书架</el-button>
      </template>
    </el-result>

    <template v-else-if="book">
      <div class="book-head">
        <NovelCover :seed="book.id" :title="book.title" :author="book.author" size="lg" class="head-cover" />
        <div class="head-info">
          <h1>{{ book.title }}</h1>
          <p class="head-meta">
            <span>{{ book.author || '未知作者' }}</span>
            <span>{{ book.chapterCount }} 章</span>
            <span>{{ formatChars(book.charCount) }}</span>
            <el-tag size="small" effect="plain">{{ formatLabel(book) }}</el-tag>
            <el-tag size="small" :type="book.source === 'scan' ? 'info' : ''" effect="plain">
              {{ book.source === 'scan' ? '本地书籍' : '导入书籍' }}
            </el-tag>
          </p>
          <p v-if="book.source === 'scan'" class="head-path" :title="book.filePath">{{ book.relPath || book.filePath }}</p>
          <div class="head-actions">
            <el-button type="primary" @click="scrollToConvert">转有声</el-button>
            <el-button @click="openChapter(0)">开始阅读</el-button>
            <el-button text type="danger" @click="removeBook">从书架移除</el-button>
          </div>
        </div>
      </div>

      <el-row :gutter="20">
        <el-col :xs="24" :md="9">
          <el-card shadow="never" class="panel">
            <template #header>
              <div class="panel-head">
                <span>目录</span>
                <span class="hint">已选 {{ selectedChapters.length }} / {{ book.chapters.length }}</span>
              </div>
            </template>
            <div class="chapter-tools">
              <el-input v-model="chapterKeyword" size="small" placeholder="搜索章节" clearable />
              <el-button size="small" @click="selectAll">全选</el-button>
              <el-button size="small" @click="invertSelection">反选</el-button>
              <el-button size="small" @click="clearSelection">清空</el-button>
            </div>
            <div v-if="isFiltering" class="chapter-tip">
              全选/反选只作用于筛选出的 {{ filteredChapters.length }} 章，清空会取消全部选择
            </div>
            <el-checkbox-group v-model="selectedChapters" class="chapter-list">
              <div v-for="chapter in pagedChapters" :key="chapter.index" class="chapter-row">
                <el-checkbox :value="chapter.index" class="chapter-check">
                  <span class="chapter-title" :title="chapter.title">{{ chapter.title }}</span>
                  <span class="chapter-meta">{{ chapter.chars }} 字</span>
                </el-checkbox>
                <el-button text size="small" type="primary" @click.stop="openChapter(chapter.index)">阅读</el-button>
              </div>
            </el-checkbox-group>
            <el-pagination
              v-if="filteredChapters.length > PAGE_SIZE"
              v-model:current-page="chapterPage"
              class="chapter-pager"
              size="small"
              background
              layout="prev, pager, next"
              :page-size="PAGE_SIZE"
              :pager-count="7"
              :total="filteredChapters.length"
            />
          </el-card>
        </el-col>

        <el-col :xs="24" :md="15">
          <el-card ref="convertPanel" shadow="never" class="panel">
            <template #header>
              <div class="panel-head">
                <span>生成有声书</span>
                <span class="hint">已选 {{ selectedChapters.length }} 章</span>
              </div>
            </template>

            <el-form label-width="92px" class="convert-form">
              <el-form-item label="语音渠道">
                <el-radio-group v-if="visibleChannels.length > 1" v-model="channelKey">
                  <el-radio-button v-for="channel in visibleChannels" :key="channel.key" :value="channel.key">
                    {{ channel.name }}
                  </el-radio-button>
                </el-radio-group>
                <span v-else-if="visibleChannels.length" class="channel-static">{{ visibleChannels[0]?.name }}</span>
              </el-form-item>
              <el-form-item :label="isVoiceSelectable ? '音色' : '渠道配置'">
                <div v-if="isVoiceSelectable" class="voice-picker">
                  <el-select v-model="voice" filterable class="voice-select">
                    <el-option v-for="item in currentChannel?.voices || []" :key="item.id" :label="item.name" :value="item.id" />
                  </el-select>
                  <span v-if="!isEdgeChannel" class="voice-picker-hint">{{ customVoiceHint }}</span>
                </div>
                <div v-else class="channel-config-summary">
                  <div v-for="row in channelConfigRows" :key="row.label" class="channel-config-row">
                    <span class="channel-config-label">{{ row.label }}</span>
                    <span class="channel-config-value">{{ row.value }}</span>
                  </div>
                </div>
              </el-form-item>
              <el-form-item v-if="isEdgeChannel" label="语速/音调">
                <div class="prosody-row">
                  <el-select v-model="rate" class="prosody-select">
                    <el-option v-for="item in RATE_OPTIONS" :key="item" :label="`语速 ${item}`" :value="item" />
                  </el-select>
                  <el-select v-model="pitch" class="prosody-select">
                    <el-option v-for="item in PITCH_OPTIONS" :key="item" :label="`音调 ${item}`" :value="item" />
                  </el-select>
                  <el-select v-model="volume" class="prosody-select">
                    <el-option v-for="item in RATE_OPTIONS" :key="item" :label="`音量 ${item}`" :value="item" />
                  </el-select>
                </div>
              </el-form-item>
              <el-form-item label="文件切分">
                <div class="split-row">
                  <span class="hint">每</span>
                  <el-input-number v-model="chaptersPerFile" :min="1" :max="200" size="small" controls-position="right" />
                  <span class="hint">章合成一个 MP3，共 {{ fileCount }} 个文件</span>
                </div>
              </el-form-item>
              <el-form-item label="输出目录">
                <div class="output-dir-row">
                  <el-select
                    v-model="outputDirInput"
                    class="output-dir-select"
                    clearable
                    filterable
                    allow-create
                    default-first-option
                    placeholder="默认目录"
                  >
                    <el-option label="默认目录" value="" />
                    <el-option
                      v-for="dir in outputDirOptions"
                      :key="dir.path"
                      :label="dir.path"
                      :value="dir.path"
                    />
                  </el-select>
                  <el-button text type="primary" @click="openOutputDirDialog">管理</el-button>
                </div>
                <div class="form-hint">
                  默认 {{ defaultOutputHint }}/{{ book.title }}/生成时间；也可直接输入绝对路径，或相对项目根目录的路径。任务成功后会记住该目录，可在「管理」中复用或移除
                </div>
              </el-form-item>
            </el-form>

            <div class="convert-actions">
              <el-button
                type="primary"
                size="large"
                :loading="creating"
                :disabled="!selectedChapters.length"
                @click="startConvert"
              >
                生成 MP3
              </el-button>
              <span class="hint">后台生成，可离开页面；完成后在下方试听或下载</span>
            </div>
          </el-card>

          <el-card shadow="never" class="panel jobs-panel">
            <template #header>
              <div class="panel-head">
                <span>生成记录</span>
                <div class="panel-actions">
                  <el-button text size="small" @click="loadJobs()">刷新</el-button>
                  <el-button
                    v-if="finishedCount"
                    text
                    size="small"
                    type="danger"
                    @click="clearJobHistory"
                  >
                    清理已结束
                  </el-button>
                </div>
              </div>
            </template>

            <div v-if="!jobs.length" class="empty">还没有生成任务</div>

            <div v-for="job in jobs" :key="job.id" class="job-item">
              <div class="job-head">
                <div class="job-title">
                  <el-tag size="small" :type="statusType(job.status)">{{ statusText(job.status) }}</el-tag>
                  <span class="job-meta">
                    {{ job.doneChapters }}/{{ job.totalChapters }} 章 · 每 {{ job.chaptersPerFile }} 章一个文件 ·
                    {{ channelName(job.channel) }}
                  </span>
                </div>
                <el-button v-if="isActive(job.status)" text type="danger" size="small" @click="stopJob(job)">
                  取消
                </el-button>
                <el-button v-else text size="small" @click="removeJob(job)">删除</el-button>
              </div>

              <el-progress
                :percentage="job.progress"
                :status="job.status === 'failed' ? 'exception' : undefined"
                :stroke-width="10"
              />
              <div v-if="job.current" class="job-current">正在生成：{{ job.current }}</div>
              <div v-if="job.outputDir" class="job-dir">
                <span class="job-dir-label">保存目录</span>
                <code class="job-dir-path" :title="job.outputDir">{{ job.outputDir }}</code>
                <el-button text size="small" type="primary" @click="copyPath(job.outputDir)">复制</el-button>
              </div>
              <el-alert v-if="job.error" :title="job.error" type="error" :closable="false" show-icon />

              <div v-if="job.outputs.length" class="output-list">
                <div v-for="(file, index) in job.outputs" :key="file.name" class="output-item">
                  <div class="output-head">
                    <span class="output-name">{{ file.name }}</span>
                    <span class="output-range">{{ chapterRange(file) }}</span>
                    <span class="output-meta">{{ formatSize(file.size) }}</span>
                    <a :href="downloadUrl(job.id, index)">
                      <el-button size="small" text type="primary">下载</el-button>
                    </a>
                  </div>
                  <audio controls preload="none" :src="file.url" />
                </div>
              </div>
            </div>
          </el-card>
        </el-col>
      </el-row>
    </template>

    <el-dialog v-model="outputDirDialog" title="输出目录管理" width="560px">
      <el-alert
        type="info"
        :closable="false"
        show-icon
        title="默认目录固定为服务器输出目录，不能移除；额外目录需要先在服务器上存在（Docker 部署请先把目录挂载进容器，再添加容器内路径）。"
      />
      <div class="output-dir-list">
        <div
          v-for="dir in novelConfig?.outputDirs || []"
          :key="dir.path"
          class="output-dir-item"
        >
          <code class="output-dir-path" :title="dir.path">{{ dir.path }}</code>
          <el-tag v-if="!dir.exists" type="warning" size="small">不存在</el-tag>
          <el-button text type="danger" size="small" @click="removeOutputDirByPath(dir.path)">移除</el-button>
        </div>
        <div v-if="!novelConfig?.outputDirs?.length" class="output-dir-empty">还没有额外目录</div>
      </div>
      <div class="output-dir-add">
        <el-input
          v-model="newOutputDir"
          placeholder="服务器上的目录绝对路径，如 /out-nas"
          @keyup.enter="submitOutputDir"
        />
        <el-button :loading="addingOutputDir" @click="submitOutputDir">添加</el-button>
      </div>
    </el-dialog>

    <el-dialog v-model="readerOpen" :title="chapterData?.title || '章节内容'" width="76%" top="5vh">
      <div class="reader-body">{{ chapterData?.content }}</div>
      <template #footer>
        <div class="reader-foot">
          <el-button :disabled="!chapterData || chapterData.index <= 0" @click="openChapter((chapterData?.index || 1) - 1)">
            上一章
          </el-button>
          <span class="hint">{{ chapterData ? `${chapterData.index + 1} / ${book?.chapters.length || 0}` : '' }}</span>
          <el-button
            :disabled="!book || !chapterData || chapterData.index >= book.chapters.length - 1"
            @click="openChapter((chapterData?.index || 0) + 1)"
          >
            下一章
          </el-button>
        </div>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import NovelCover from '@/components/NovelCover.vue'
import { useAudioConfigStore } from '@/stores/audioConfig'
import {
  addNovelOutputDir,
  cancelJob,
  clearFinishedJobs,
  createJob,
  deleteBook,
  deleteJob,
  downloadUrl,
  getBook,
  getChapter,
  getChannels,
  getNovelConfig,
  listJobs,
  removeNovelOutputDir,
  type BookDetail,
  type BookFormat,
  type ChapterContent,
  type NovelChannel,
  type NovelChannelKey,
  type NovelConfig,
  type NovelJob,
  type NovelJobStatus,
  type NovelOutput,
} from '@/api/novel'

const RATE_OPTIONS = ['-50%', '-25%', '+0%', '+25%', '+50%']
const PITCH_OPTIONS = ['-20Hz', '-10Hz', '+0Hz', '+10Hz', '+20Hz']

const STATUS_TEXT: Record<NovelJobStatus, string> = {
  queued: '排队中',
  running: '生成中',
  completed: '已完成',
  failed: '失败',
  cancelled: '已取消',
  interrupted: '已中断',
}
const STATUS_TYPE: Record<NovelJobStatus, '' | 'success' | 'info' | 'warning' | 'danger'> = {
  queued: 'info',
  running: 'warning',
  completed: 'success',
  failed: 'danger',
  cancelled: 'info',
  interrupted: 'danger',
}

const route = useRoute()
const router = useRouter()
const bookId = String(route.params.id || '')

// 从书架进入时带着书架状态（页码/目录/搜索词），返回时原样带回
function backToShelf() {
  router.push({ path: '/novel', query: { ...route.query } })
}
const { audioConfig } = useAudioConfigStore()

const loading = ref(true)
const book = ref<BookDetail | null>(null)
const channels = ref<NovelChannel[]>([])
const selectedChapters = ref<number[]>([])
const chapterKeyword = ref('')
const chapterPage = ref(1)
/** Rendering 2000+ checkboxes makes every click feel dead; keep the DOM small. */
const PAGE_SIZE = 100

const channelKey = ref<NovelChannelKey>('easyvoice')
const voice = ref('zh-CN-YunxiNeural')
const rate = ref('+0%')
const pitch = ref('+0Hz')
const volume = ref('+0%')
const chaptersPerFile = ref(1)
const creating = ref(false)
const outputDirInput = ref('')
const novelConfig = ref<NovelConfig | null>(null)
const outputDirOptions = computed(() => novelConfig.value?.outputDirs || [])
const outputDirDialog = ref(false)
const newOutputDir = ref('')
const addingOutputDir = ref(false)

const jobs = ref<NovelJob[]>([])
const readerOpen = ref(false)
const chapterData = ref<ChapterContent | null>(null)

const convertPanel = ref<{ $el?: HTMLElement } | null>(null)

let pollTimer: ReturnType<typeof setInterval> | undefined

const currentChannel = computed(() => channels.value.find((channel) => channel.key === channelKey.value))
// A channel saved as default on the generate page is used directly here; listing it
// again as a separate option would only duplicate the same choice.
const visibleChannels = computed(() => {
  const saved = channels.value.find((channel) => channel.key === 'easyvoice')?.savedDefault
  return saved ? channels.value.filter((channel) => channel.key === 'easyvoice') : channels.value
})
const isEdgeChannel = computed(() => !currentChannel.value?.provider || currentChannel.value.provider === 'edge')
const savedVoiceMode = computed(() =>
  currentChannel.value?.provider === 'mimo' ? currentChannel.value.voiceMode || 'voice' : 'voice'
)
const isVoiceSelectable = computed(() => {
  const channel = currentChannel.value
  if (!channel) return false
  if (isEdgeChannel.value) return true
  return channel.provider !== 'mimo' || (channel.voiceMode || 'voice') === 'voice'
})
const customVoiceHint = computed(() => {
  const channel = currentChannel.value
  const source = channel?.sourceName || channel?.name || '渠道'
  return `已加载「${source}」保存的音色，可临时调整（仅本次转换）`
})
const channelConfigRows = computed(() => {
  const channel = currentChannel.value
  if (!channel || isVoiceSelectable.value) return []
  const rows: { label: string; value: string }[] = []
  if (channel.sourceName) rows.push({ label: '默认渠道', value: channel.sourceName })
  if (channel.provider === 'mimo') {
    const modeLabel = { voice: '基础音色', clone: '声音克隆', design: '声音设计' }[savedVoiceMode.value]
    rows.push({ label: '合成模式', value: modeLabel })
    if (savedVoiceMode.value === 'clone') {
      rows.push({ label: '参考音频', value: '使用渠道保存的参考音频' })
    } else if (savedVoiceMode.value === 'design') {
      if (channel.voiceDescription) rows.push({ label: '声音描述', value: channel.voiceDescription })
    }
  }
  if (channel.instruction) rows.push({ label: '语气指令', value: channel.instruction })
  return rows
})
const filteredChapters = computed(() => {
  if (!book.value) return []
  const key = chapterKeyword.value.trim().toLowerCase()
  if (!key) return book.value.chapters
  return book.value.chapters.filter((chapter) => chapter.title.toLowerCase().includes(key))
})
const pagedChapters = computed(() => {
  const start = (chapterPage.value - 1) * PAGE_SIZE
  return filteredChapters.value.slice(start, start + PAGE_SIZE)
})
const isFiltering = computed(() => !!chapterKeyword.value.trim())
const fileCount = computed(() =>
  selectedChapters.value.length ? Math.ceil(selectedChapters.value.length / Math.max(1, chaptersPerFile.value)) : 0
)

watch(chapterKeyword, () => {
  chapterPage.value = 1
})
watch(filteredChapters, () => {
  const maxPage = Math.max(1, Math.ceil(filteredChapters.value.length / PAGE_SIZE))
  if (chapterPage.value > maxPage) chapterPage.value = maxPage
})

function applyChannelDefaults(channel: NovelChannel | undefined) {
  voice.value = channel?.defaultVoice || ''
  rate.value = channel?.defaultRate || '+0%'
  pitch.value = channel?.defaultPitch || '+0Hz'
  volume.value = channel?.defaultVolume || '+0%'
}

watch(channelKey, () => {
  applyChannelDefaults(currentChannel.value)
})

const isActive = (status: NovelJobStatus) => status === 'queued' || status === 'running'
const finishedCount = computed(() => jobs.value.filter((job) => !isActive(job.status)).length)
const statusText = (status: NovelJobStatus) => STATUS_TEXT[status] ?? status
const statusType = (status: NovelJobStatus) => STATUS_TYPE[status] ?? 'info'
const channelName = (key: NovelChannelKey) => channels.value.find((channel) => channel.key === key)?.name || key
const formatChars = (chars: number) => (chars >= 10000 ? `${(chars / 10000).toFixed(1)} 万字` : `${chars} 字`)
const formatLabel = (book: { format?: BookFormat; archivePath?: string }) => {
  const inner = (book.format || 'txt').toUpperCase()
  if (!book.archivePath) return inner
  return `${/\.rar$/i.test(book.archivePath) ? 'RAR' : 'ZIP'} · ${inner}`
}
const formatSize = (bytes: number) =>
  bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`
const defaultOutputHint = computed(() => novelConfig.value?.outputDir || 'novel-output')

function chapterRange(file: NovelOutput): string {
  const from = file.fromIndex + 1
  const to = file.toIndex + 1
  return to > from ? `第${from}-${to}章` : `第${from}章`
}

async function copyPath(text?: string) {
  if (!text) return
  try {
    await navigator.clipboard.writeText(text)
    ElMessage.success('路径已复制')
  } catch {
    ElMessage.warning('复制失败，请手动选择路径')
  }
}

async function loadBook() {
  loading.value = true
  try {
    const detail = await getBook(bookId)
    book.value = detail
    selectedChapters.value = detail.chapters.map((chapter) => chapter.index)
  } catch (err) {
    book.value = null
    ElMessage.error((err as Error).message)
  } finally {
    loading.value = false
  }
}

async function loadChannels() {
  try {
    channels.value = await getChannels()
    // Follow the generate page: a saved default channel is used directly; otherwise
    // start from the channel last selected there (e.g. a MiMo voice/clone/design config).
    const lastKey = audioConfig.voiceMode.startsWith('channel:')
      ? audioConfig.voiceMode.slice('channel:'.length)
      : ''
    const lastChannel = lastKey ? visibleChannels.value.find((item) => item.key === lastKey) : undefined
    channelKey.value = lastChannel?.key ?? 'easyvoice'
    applyChannelDefaults(lastChannel ?? currentChannel.value)
  } catch (err) {
    ElMessage.error((err as Error).message)
  }
}

async function loadConfig() {
  try {
    novelConfig.value = await getNovelConfig()
  } catch {
    // Only used as a hint for the default output directory.
  }
}

function openOutputDirDialog() {
  outputDirDialog.value = true
  newOutputDir.value = ''
}

async function submitOutputDir() {
  const dir = newOutputDir.value.trim()
  if (!dir) return
  addingOutputDir.value = true
  try {
    novelConfig.value = await addNovelOutputDir(dir)
    newOutputDir.value = ''
    ElMessage.success('输出目录已添加')
  } catch (err) {
    ElMessage.error((err as Error).message)
  } finally {
    addingOutputDir.value = false
  }
}

async function removeOutputDirByPath(dir: string) {
  try {
    novelConfig.value = await removeNovelOutputDir(dir)
    if (outputDirInput.value === dir) outputDirInput.value = ''
    ElMessage.success('输出目录已移除')
  } catch (err) {
    ElMessage.error((err as Error).message)
  }
}

async function loadJobs(silent = false) {
  try {
    const previous = new Map(jobs.value.map((job) => [job.id, job.status]))
    const next = await listJobs(bookId)
    // A finished job may have remembered a typed custom output directory.
    const newlyCompleted = next.some(
      (job) => job.status === 'completed' && previous.has(job.id) && previous.get(job.id) !== 'completed'
    )
    jobs.value = next
    if (newlyCompleted) void loadConfig()
  } catch (err) {
    if (!silent) ElMessage.error((err as Error).message)
  }
}

function selectAll() {
  const merged = new Set([...selectedChapters.value, ...filteredChapters.value.map((chapter) => chapter.index)])
  selectedChapters.value = [...merged].sort((a, b) => a - b)
}

function invertSelection() {
  const selected = new Set(selectedChapters.value)
  for (const chapter of filteredChapters.value) {
    if (selected.has(chapter.index)) selected.delete(chapter.index)
    else selected.add(chapter.index)
  }
  selectedChapters.value = [...selected].sort((a, b) => a - b)
}

function clearSelection() {
  selectedChapters.value = []
}

function scrollToConvert() {
  convertPanel.value?.$el?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

async function openChapter(index: number) {
  try {
    chapterData.value = await getChapter(bookId, index)
    readerOpen.value = true
  } catch (err) {
    ElMessage.error((err as Error).message)
  }
}

async function startConvert() {
  if (!selectedChapters.value.length) {
    ElMessage.warning('请至少选择一章')
    return
  }
  creating.value = true
  try {
    const channel = currentChannel.value
    // Custom voice-mode channels preload their saved voice but allow a per-job override.
    const voiceForChannel =
      isVoiceSelectable.value && channel?.voices.some((item) => item.id === voice.value)
        ? voice.value
        : channel?.defaultVoice || voice.value
    const job = await createJob(bookId, {
      channel: channelKey.value,
      voice: voiceForChannel,
      rate: rate.value,
      pitch: pitch.value,
      volume: volume.value,
      chaptersPerFile: chaptersPerFile.value,
      chapterIndices: [...selectedChapters.value],
      outputDir: outputDirInput.value.trim() || undefined,
    })
    jobs.value = [job, ...jobs.value.filter((item) => item.id !== job.id)]
    ElMessage.success('已加入生成队列，可在下方查看进度')
  } catch (err) {
    ElMessage.error((err as Error).message)
  } finally {
    creating.value = false
  }
}

async function stopJob(job: NovelJob) {
  try {
    await ElMessageBox.confirm('确定取消这个生成任务吗？', '操作提示', {
      confirmButtonText: '取消任务',
      cancelButtonText: '继续生成',
      type: 'warning',
    })
  } catch {
    return
  }
  try {
    const updated = await cancelJob(job.id)
    jobs.value = jobs.value.map((item) => (item.id === updated.id ? updated : item))
  } catch (err) {
    ElMessage.error((err as Error).message)
  }
}

async function removeJob(job: NovelJob) {
  const tip = job.outputs.length
    ? '删除这条生成记录？已生成的音频文件会保留在保存目录中。'
    : '删除这条生成记录？'
  try {
    await ElMessageBox.confirm(tip, '删除记录', {
      confirmButtonText: '删除',
      cancelButtonText: '取消',
      type: 'warning',
    })
  } catch {
    return
  }
  try {
    await deleteJob(job.id)
    jobs.value = jobs.value.filter((item) => item.id !== job.id)
    ElMessage.success('记录已删除')
  } catch (err) {
    ElMessage.error((err as Error).message)
  }
}

async function clearJobHistory() {
  try {
    await ElMessageBox.confirm(
      '清理这条书下所有已结束的生成记录？已生成的音频文件会保留在保存目录中。',
      '清理记录',
      { confirmButtonText: '清理', cancelButtonText: '取消', type: 'warning' }
    )
  } catch {
    return
  }
  try {
    const { removed } = await clearFinishedJobs(bookId)
    await loadJobs(true)
    ElMessage.success(removed ? `已清理 ${removed} 条记录` : '没有可清理的记录')
  } catch (err) {
    ElMessage.error((err as Error).message)
  }
}

async function removeBook() {
  if (!book.value) return
  const tip =
    book.value.source === 'scan'
      ? `将《${book.value.title}》从书架移除？源文件不会被删除，重新扫描也不会再出现。`
      : `删除《${book.value.title}》及其生成的音频？`
  try {
    await ElMessageBox.confirm(tip, '移除确认', {
      confirmButtonText: '移除',
      cancelButtonText: '取消',
      type: 'warning',
    })
  } catch {
    return
  }
  try {
    await deleteBook(book.value.id)
    ElMessage.success('已移除')
    backToShelf()
  } catch (err) {
    ElMessage.error((err as Error).message)
  }
}

onMounted(async () => {
  await Promise.all([loadBook(), loadChannels(), loadJobs(true), loadConfig()])
  pollTimer = setInterval(() => {
    if (jobs.value.some((job) => isActive(job.status))) void loadJobs(true)
  }, 3000)
})

onBeforeUnmount(() => {
  if (pollTimer) clearInterval(pollTimer)
})
</script>

<style scoped lang="less">
.book-page {
  max-width: var(--ev-page-max);
  margin: 0 auto;
  padding: 20px 0 56px;
  min-height: 60vh;
}
.back {
  margin-bottom: 10px;
}
.book-head {
  display: flex;
  gap: 22px;
  margin-bottom: 22px;
}
.head-cover {
  flex-shrink: 0;
}
.head-info {
  min-width: 0;
  display: flex;
  flex-direction: column;
  justify-content: center;
  h1 {
    margin: 0 0 8px;
    font-size: 26px;
    color: var(--ev-text);
    word-break: break-word;
  }
}
.head-meta {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  margin: 0 0 6px;
  font-size: 13px;
  color: var(--ev-text-muted, #6b7280);
}
.head-path {
  margin: 0 0 10px;
  font-size: 12px;
  color: var(--ev-text-muted, #9ca3af);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.head-actions {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}
.panel {
  margin-bottom: 20px;
}
.panel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-weight: 600;
}
.hint {
  font-size: 12px;
  font-weight: 400;
  color: var(--ev-text-muted, #6b7280);
}
.chapter-tools {
  display: flex;
  gap: 8px;
  margin-bottom: 8px;
}
.chapter-tip {
  margin-bottom: 8px;
  font-size: 12px;
  color: var(--ev-text-muted, #9ca3af);
}
.chapter-pager {
  margin-top: 10px;
  justify-content: center;
}
.chapter-list {
  max-height: 460px;
  overflow-y: auto;
  padding-right: 4px;
  display: flex;
  flex-direction: column;
}
.chapter-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 3px 0;
  border-bottom: 1px dashed rgba(0, 0, 0, 0.05);
}
.chapter-check {
  flex: 1;
  min-width: 0;
  :deep(.el-checkbox__label) {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }
}
.chapter-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.chapter-meta {
  flex-shrink: 0;
  font-size: 12px;
  color: var(--ev-text-muted, #9ca3af);
}
.voice-select {
  max-width: 320px;
}
.voice-picker {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.voice-picker-hint {
  font-size: 12.5px;
  color: var(--ev-text-muted, #9ca3af);
}
.channel-static {
  font-size: 14px;
  color: var(--ev-text, #e5e7eb);
}
.channel-config-summary {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12.5px;
  line-height: 1.5;
}
.channel-config-row {
  display: flex;
  gap: 8px;
}
.channel-config-label {
  flex: 0 0 64px;
  color: var(--ev-text-muted, #9ca3af);
}
.channel-config-value {
  color: var(--ev-text, #e5e7eb);
  word-break: break-word;
}
.prosody-row {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}
.prosody-select {
  width: 148px;
}
.split-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.output-dir-row {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
}
.output-dir-select {
  flex: 1;
  min-width: 0;
}
.output-dir-list {
  margin: 14px 0;
  max-height: 240px;
  overflow-y: auto;
}
.output-dir-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 0;
  border-bottom: 1px solid var(--el-border-color-lighter);
}
.output-dir-path {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
  font-size: 12px;
}
.output-dir-empty {
  padding: 16px 0;
  text-align: center;
  font-size: 13px;
  color: var(--ev-text-muted, #9ca3af);
}
.output-dir-add {
  display: flex;
  gap: 8px;
}
.convert-actions {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}
.empty {
  padding: 24px 12px;
  text-align: center;
  color: var(--ev-text-muted, #9ca3af);
  font-size: 14px;
}
.job-item {
  padding: 10px 0;
  border-bottom: 1px solid rgba(0, 0, 0, 0.06);
  &:last-child {
    border-bottom: none;
  }
}
.job-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 8px;
}
.panel-actions {
  display: flex;
  align-items: center;
  gap: 4px;
}
.job-title {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.job-meta {
  font-size: 12px;
  color: var(--ev-text-muted, #6b7280);
}
.job-current {
  margin-top: 6px;
  font-size: 12px;
  color: var(--ev-text-muted, #6b7280);
}
.job-dir {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 6px;
  font-size: 12px;
}
.job-dir-label {
  flex: none;
  color: var(--ev-text-muted, #6b7280);
}
.job-dir-path {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
  padding: 2px 6px;
  border-radius: 4px;
  background: var(--el-fill-color-light);
}
.form-hint {
  margin-top: 4px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--ev-text-muted, #6b7280);
  word-break: break-all;
}
.output-range {
  flex: none;
  font-size: 12px;
  color: var(--ev-text-muted, #9ca3af);
}
.output-list {
  margin-top: 10px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.output-head {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 13px;
}
.output-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.output-meta {
  color: var(--ev-text-muted, #9ca3af);
  font-size: 12px;
}
.output-item audio {
  width: 100%;
  margin-top: 4px;
  height: 36px;
}
.reader-body {
  max-height: 70vh;
  overflow-y: auto;
  padding: 8px 26px 24px;
  font-size: 17px;
  line-height: 2;
  color: #303133;
  white-space: pre-wrap;
  word-break: break-word;
  text-align: justify;
}
.reader-foot {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 24px;
  width: 100%;
}
@media (max-width: 768px) {
  .book-head {
    gap: 14px;
  }
  .head-info h1 {
    font-size: 20px;
  }
  .prosody-select {
    width: 100%;
  }
  .chapter-tools {
    flex-wrap: wrap;
  }
  .reader-body {
    padding: 4px 4px 16px;
    font-size: 16px;
  }
}
</style>
