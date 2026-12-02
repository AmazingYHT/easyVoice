<template>
  <div class="novel-page">
    <div class="page-head">
      <div>
        <h1>小说书架</h1>
        <p>扫描服务器上的小说目录，或用浏览器导入 txt；点开书籍即可阅读并转成有声</p>
      </div>
      <div class="head-actions">
        <el-button type="primary" @click="openScanDialog">扫描本地书籍</el-button>
        <el-upload
          ref="uploadRef"
          :auto-upload="false"
          :show-file-list="false"
          accept=".txt"
          :on-change="handleFile"
        >
          <el-button>上传 txt</el-button>
        </el-upload>
        <el-button @click="openPaste">粘贴文本</el-button>
      </div>
    </div>

    <div class="toolbar">
      <el-input v-model="keyword" class="search" placeholder="搜索书名或作者" clearable />
      <span class="hint">共 {{ filteredBooks.length }} 本</span>
      <span class="spacer" />
      <el-button text :loading="booksLoading" @click="loadBooks">刷新</el-button>
    </div>

    <div v-loading="booksLoading" class="shelf">
      <div v-if="!filteredBooks.length" class="empty">
        <p>{{ books.length ? '没有匹配的书籍' : '书架还是空的' }}</p>
        <el-button v-if="!books.length" type="primary" plain @click="openScanDialog">扫描本地书籍</el-button>
      </div>

      <div v-for="book in filteredBooks" :key="book.id" class="book-card" @click="openBook(book)">
        <div class="cover-wrap">
          <NovelCover :seed="book.id" :title="book.title" :author="book.author" />
          <span class="source-tag">{{ book.source === 'scan' ? '本地' : '导入' }}</span>
          <el-dropdown trigger="click" class="book-menu" @command="(cmd: string) => handleCommand(cmd, book)">
            <el-button class="menu-btn" text size="small" @click.stop>⋯</el-button>
            <template #dropdown>
              <el-dropdown-menu>
                <el-dropdown-item command="open">打开</el-dropdown-item>
                <el-dropdown-item command="remove" divided>从书架移除</el-dropdown-item>
              </el-dropdown-menu>
            </template>
          </el-dropdown>
        </div>
        <div class="book-info">
          <div class="book-name" :title="book.title">{{ book.title }}</div>
          <div class="book-sub">{{ book.author || '未知作者' }}</div>
          <div class="book-meta">{{ book.chapterCount }} 章 · {{ formatChars(book.charCount) }}</div>
        </div>
      </div>
    </div>

    <el-dialog v-model="scanDialog" title="本地书库" width="660px">
      <el-alert
        type="info"
        :closable="false"
        show-icon
        title="扫描服务器本机目录里的 .txt 小说（含子目录）。Docker 部署需先把宿主机目录挂载进容器，再填写容器内路径。"
      />

      <div class="library-dir">
        <span>默认书库：</span>
        <code>{{ library.defaultDir }}</code>
      </div>

      <div class="source-list">
        <div v-for="source in library.sources" :key="source.path" class="source-item">
          <div class="source-main">
            <div class="source-path">{{ source.path }}</div>
            <div class="source-meta">
              <el-tag v-if="source.isDefault" size="small" type="info">默认</el-tag>
              <el-tag v-if="!source.exists" size="small" type="danger">目录不存在</el-tag>
              <span v-else>{{ source.bookCount }} 本</span>
            </div>
          </div>
          <el-button v-if="!source.isDefault" text type="danger" size="small" @click="removeSource(source)">
            移除
          </el-button>
        </div>
      </div>

      <div class="source-add">
        <el-input v-model="newSource" placeholder="服务器本机绝对路径，如 D:/小说 或 /books" @keyup.enter="addSource" />
        <el-button :loading="addingSource" @click="addSource">添加</el-button>
      </div>

      <template #footer>
        <div class="scan-foot">
          <el-button text size="small" :disabled="!library.excludedCount" @click="restoreExcluded">
            恢复已移除书籍{{ library.excludedCount ? `（${library.excludedCount}）` : '' }}
          </el-button>
          <span class="spacer" />
          <el-button @click="scanDialog = false">关闭</el-button>
          <el-button type="primary" :loading="scanning" @click="runScan()">开始扫描</el-button>
        </div>
      </template>
    </el-dialog>

    <el-dialog v-model="pasteDialog" title="粘贴文本" width="640px">
      <el-form label-position="top">
        <el-form-item label="标题">
          <el-input v-model="pasteTitle" placeholder="可留空自动生成" />
        </el-form-item>
        <el-form-item label="正文">
          <el-input v-model="pasteText" type="textarea" :rows="14" placeholder="粘贴小说全文…" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="pasteDialog = false">取消</el-button>
        <el-button type="primary" :loading="pasteLoading" @click="submitPaste">导入</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import type { UploadFile, UploadInstance } from 'element-plus'
import NovelCover from '@/components/NovelCover.vue'
import {
  addLibrarySource,
  clearExcludedBooks,
  createBook,
  deleteBook,
  getLibrary,
  listBooks,
  removeLibrarySource,
  scanLibrary,
  type BookSummary,
  type LibraryInfo,
  type LibrarySource,
} from '@/api/novel'

const router = useRouter()
const uploadRef = ref<UploadInstance>()
const books = ref<BookSummary[]>([])
const booksLoading = ref(false)
const keyword = ref('')

const scanDialog = ref(false)
const scanning = ref(false)
const addingSource = ref(false)
const newSource = ref('')
const library = ref<LibraryInfo>({ defaultDir: '', sources: [], excludedCount: 0 })

const pasteDialog = ref(false)
const pasteTitle = ref('')
const pasteText = ref('')
const pasteLoading = ref(false)

const filteredBooks = computed(() => {
  const key = keyword.value.trim().toLowerCase()
  if (!key) return books.value
  return books.value.filter(
    (book) => book.title.toLowerCase().includes(key) || (book.author || '').toLowerCase().includes(key)
  )
})

const formatChars = (chars: number) => (chars >= 10000 ? `${(chars / 10000).toFixed(1)} 万字` : `${chars} 字`)

async function loadBooks() {
  booksLoading.value = true
  try {
    books.value = await listBooks()
  } catch (err) {
    ElMessage.error((err as Error).message)
  } finally {
    booksLoading.value = false
  }
}

async function loadLibrary() {
  try {
    library.value = await getLibrary()
  } catch (err) {
    ElMessage.error((err as Error).message)
  }
}

function openBook(book: BookSummary) {
  router.push(`/novel/${book.id}`)
}

async function openScanDialog() {
  scanDialog.value = true
  await loadLibrary()
}

async function runScan(path?: string) {
  scanning.value = true
  try {
    const result = await scanLibrary(path)
    const parts = [`发现 ${result.added + result.updated + result.unchanged} 本`]
    if (result.added) parts.push(`新增 ${result.added}`)
    if (result.updated) parts.push(`更新 ${result.updated}`)
    if (result.removed) parts.push(`下架 ${result.removed}`)
    if (result.skipped) parts.push(`跳过 ${result.skipped}`)
    ElMessage.success(`扫描完成：${parts.join('，')}`)
    await Promise.all([loadBooks(), loadLibrary()])
  } catch (err) {
    ElMessage.error((err as Error).message)
  } finally {
    scanning.value = false
  }
}

async function addSource() {
  if (!newSource.value.trim()) {
    ElMessage.warning('请输入目录路径')
    return
  }
  addingSource.value = true
  try {
    await addLibrarySource(newSource.value.trim())
    ElMessage.success('目录已添加，开始扫描…')
    newSource.value = ''
    await runScan()
  } catch (err) {
    ElMessage.error((err as Error).message)
  } finally {
    addingSource.value = false
  }
}

async function removeSource(source: LibrarySource) {
  try {
    await ElMessageBox.confirm(
      `从书库移除该目录？目录内的书会从书架消失（不会删除源文件）。\n${source.path}`,
      '移除目录',
      { confirmButtonText: '移除', cancelButtonText: '取消', type: 'warning' }
    )
  } catch {
    return
  }
  try {
    const result = await removeLibrarySource(source.path)
    library.value = result.info
    await loadBooks()
    ElMessage.success(`已移除目录${result.removed ? `及 ${result.removed} 本书` : ''}`)
  } catch (err) {
    ElMessage.error((err as Error).message)
  }
}

async function restoreExcluded() {
  try {
    const { cleared } = await clearExcludedBooks()
    ElMessage.success(`已恢复 ${cleared} 本被隐藏的书籍，重新扫描即可回到书架`)
    await Promise.all([loadLibrary(), runScan()])
  } catch (err) {
    ElMessage.error((err as Error).message)
  }
}

function handleCommand(command: string, book: BookSummary) {
  if (command === 'open') openBook(book)
  else if (command === 'remove') removeBook(book)
}

async function removeBook(book: BookSummary) {
  const tip =
    book.source === 'scan'
      ? `将《${book.title}》从书架移除？源文件不会被删除，重新扫描也不会再出现（可在书库对话框恢复）。`
      : `删除《${book.title}》及其生成的音频？`
  try {
    await ElMessageBox.confirm(tip, book.source === 'scan' ? '移出书架' : '删除确认', {
      confirmButtonText: book.source === 'scan' ? '移除' : '删除',
      cancelButtonText: '取消',
      type: 'warning',
    })
  } catch {
    return
  }
  try {
    await deleteBook(book.id)
    books.value = books.value.filter((item) => item.id !== book.id)
    await loadLibrary()
    ElMessage.success('已移除')
  } catch (err) {
    ElMessage.error((err as Error).message)
  }
}

async function readTextFile(file: File): Promise<string> {
  const buffer = await file.arrayBuffer()
  for (const encoding of ['utf-8', 'gb18030']) {
    try {
      return new TextDecoder(encoding, { fatal: true }).decode(buffer)
    } catch {
      // try the next encoding
    }
  }
  return new TextDecoder('utf-8').decode(buffer)
}

async function importBook(title: string, text: string) {
  const book = await createBook(title, text)
  ElMessage.success(`已导入：${book.title}（${book.chapterCount} 章）`)
  router.push(`/novel/${book.id}`)
}

async function handleFile(uploadFile: UploadFile) {
  const raw = uploadFile.raw
  if (!raw) return
  try {
    const text = await readTextFile(raw)
    await importBook(raw.name.replace(/\.txt$/i, ''), text)
  } catch (err) {
    ElMessage.error((err as Error).message)
  } finally {
    uploadRef.value?.clearFiles()
  }
}

function openPaste() {
  pasteTitle.value = ''
  pasteText.value = ''
  pasteDialog.value = true
}

async function submitPaste() {
  if (!pasteText.value.trim()) {
    ElMessage.warning('请粘贴正文内容')
    return
  }
  pasteLoading.value = true
  try {
    await importBook(pasteTitle.value.trim(), pasteText.value)
    pasteDialog.value = false
  } catch (err) {
    ElMessage.error((err as Error).message)
  } finally {
    pasteLoading.value = false
  }
}

onMounted(() => {
  void loadBooks()
})
</script>

<style scoped lang="less">
.novel-page {
  max-width: var(--ev-page-max);
  margin: 0 auto;
  padding: 28px 0 56px;
}
.page-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
  margin-bottom: 18px;
  h1 {
    margin: 0 0 6px;
    font-size: 26px;
    color: var(--ev-text);
  }
  p {
    margin: 0;
    color: var(--ev-text-muted, #6b7280);
    font-size: 14px;
  }
}
.head-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.toolbar {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 18px;
}
.search {
  max-width: 260px;
}
.hint {
  font-size: 12px;
  color: var(--ev-text-muted, #6b7280);
}
.spacer {
  flex: 1;
}
.shelf {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(156px, 1fr));
  gap: 22px 18px;
  min-height: 200px;
}
.empty {
  grid-column: 1 / -1;
  padding: 56px 12px;
  text-align: center;
  color: var(--ev-text-muted, #9ca3af);
  font-size: 14px;
  p {
    margin: 0 0 14px;
  }
}
.book-card {
  cursor: pointer;
  transition: transform 0.18s ease;
  &:hover {
    transform: translateY(-4px);
    .book-name {
      color: var(--ev-accent, #409eff);
    }
  }
}
.cover-wrap {
  position: relative;
}
.source-tag {
  position: absolute;
  left: 8px;
  bottom: 8px;
  padding: 1px 6px;
  border-radius: 4px;
  background: rgba(0, 0, 0, 0.35);
  color: #fff;
  font-size: 11px;
  backdrop-filter: blur(2px);
}
.book-menu {
  position: absolute;
  top: 4px;
  right: 4px;
}
.menu-btn {
  color: #fff;
  background: rgba(0, 0, 0, 0.25);
  min-width: 24px;
  padding: 0 6px;
  &:hover {
    background: rgba(0, 0, 0, 0.45);
    color: #fff;
  }
}
.book-info {
  padding: 8px 2px 0;
}
.book-name {
  font-size: 14px;
  font-weight: 600;
  color: var(--ev-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  transition: color 0.18s;
}
.book-sub {
  margin-top: 2px;
  font-size: 12px;
  color: var(--ev-text-muted, #6b7280);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.book-meta {
  margin-top: 2px;
  font-size: 12px;
  color: var(--ev-text-muted, #9ca3af);
}
.library-dir {
  margin: 12px 0;
  font-size: 13px;
  color: var(--ev-text-muted, #6b7280);
  code {
    padding: 2px 6px;
    border-radius: 4px;
    background: rgba(0, 0, 0, 0.05);
    font-size: 12px;
    word-break: break-all;
  }
}
.source-list {
  max-height: 220px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-bottom: 12px;
}
.source-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 10px;
  border: 1px solid rgba(0, 0, 0, 0.06);
  border-radius: 8px;
}
.source-main {
  min-width: 0;
}
.source-path {
  font-size: 13px;
  word-break: break-all;
}
.source-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 4px;
  font-size: 12px;
  color: var(--ev-text-muted, #6b7280);
}
.source-add {
  display: flex;
  gap: 8px;
}
.scan-foot {
  display: flex;
  align-items: center;
  width: 100%;
}
@media (max-width: 768px) {
  .novel-page {
    padding-top: 16px;
  }
  .shelf {
    grid-template-columns: repeat(auto-fill, minmax(120px, 1fr));
    gap: 16px 12px;
  }
  .search {
    max-width: none;
    flex: 1;
  }
  .source-add {
    flex-direction: column;
  }
}
</style>
