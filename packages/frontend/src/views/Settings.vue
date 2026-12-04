<template>
  <div class="settings-page">
    <div class="page-head">
      <div>
        <h1>渠道设置</h1>
        <p>管理语音合成渠道；添加后可在「生成语音」和「小说转有声」中直接选择</p>
      </div>
      <el-button type="primary" @click="openAdd">添加渠道</el-button>
    </div>

    <div class="section-title">内置渠道</div>
    <div class="channel-list">
      <div v-for="channel in builtin" :key="channel.key" class="channel-card builtin">
        <div class="channel-main">
          <div class="channel-name">
            {{ channel.name }}
            <el-tag size="small" type="info">内置</el-tag>
            <template v-if="channel.provider === 'google' || channel.provider === 'mimo'">
              <el-tag v-if="channel.configured" size="small" type="success">已配置</el-tag>
              <el-tag v-else size="small" type="warning">未配置</el-tag>
            </template>
          </div>
          <div class="channel-meta">
            <template v-if="channel.provider === 'edge'">
              Edge TTS · 免费 · 支持小说转有声
              <template v-if="channel.defaultChannelName">
                · 当前默认「{{ channel.defaultChannelName }}」
              </template>
            </template>
            <template v-else-if="channel.provider === 'google'">
              Google Cloud TTS · {{ googleChannelMeta(channel) }}
            </template>
            <template v-else>小米 MiMo · {{ mimoChannelMeta(channel) }}</template>
          </div>
        </div>
        <div v-if="channel.provider !== 'edge'" class="channel-actions">
          <el-button
            v-if="channel.configured"
            text
            size="small"
            :loading="testKey === channel.key"
            @click="testSaved(channel.key)"
          >
            测试
          </el-button>
          <el-button text size="small" @click="openBuiltin(channel)">
            {{ channel.configured ? '编辑' : '配置' }}
          </el-button>
        </div>
      </div>
    </div>

    <div class="section-title">自定义渠道</div>
    <div v-loading="loading" class="channel-list">
      <div v-if="!customChannels.length && !loading" class="empty">
        <p>还没有自定义渠道。可添加 OpenAI 兼容的 TTS 服务。</p>
      </div>
      <div v-for="channel in customChannels" :key="channel.key" class="channel-card">
        <div class="channel-main">
          <div class="channel-name">
            {{ channel.name }}
            <el-tag size="small">{{ providerLabel(channel.provider) }}</el-tag>
            <el-tag v-if="!channel.enabled" size="small" type="warning">已停用</el-tag>
            <el-tag v-if="channel.supportsNovel" size="small" type="success">小说可用</el-tag>
          </div>
          <div class="channel-meta">
            {{ [channel.model, channel.baseUrl, `默认音色 ${channel.defaultVoice}`].filter(Boolean).join(' · ') }}
          </div>
        </div>
        <div class="channel-actions">
          <el-button
            text
            size="small"
            :loading="testKey === channel.key"
            @click="testSaved(channel.key)"
          >
            测试
          </el-button>
          <el-button text size="small" @click="openEdit(channel)">编辑</el-button>
          <el-button text size="small" class="ev-danger-text" @click="remove(channel)">删除</el-button>
        </div>
      </div>
    </div>

    <p class="storage-hint">
      API Key 在服务端加密保存，页面不再回显；生成时由服务端取出调用对应渠道。
    </p>

    <div class="section-title">音频存储</div>
    <div class="channel-list">
      <div class="channel-card">
        <div class="channel-main">
          <div class="channel-name">生成音频</div>
          <div class="channel-meta">
            共 {{ formatSize(audioStorage.bytes) }} · {{ audioStorage.files }} 个文件（试听 / 生成的
            mp3、字幕与分段临时文件；分段缓存保留）
          </div>
        </div>
        <div class="channel-actions">
          <el-button text size="small" :loading="storageLoading" @click="loadAudioStorage">
            刷新
          </el-button>
          <el-button
            text
            size="small"
            class="ev-danger-text"
            :disabled="!audioStorage.files"
            :loading="clearingAudio"
            @click="clearAudio"
          >
            清理
          </el-button>
        </div>
      </div>
    </div>

    <el-dialog
      v-model="dialogVisible"
      :title="dialogTitle"
      width="520px"
      :close-on-click-modal="false"
    >
      <el-form label-position="top">
        <el-form-item v-if="!builtinGoogle && !builtinMimo" label="渠道类型">
          <el-radio-group v-model="form.provider" :disabled="!!editingKey">
            <el-radio-button label="openai">OpenAI 兼容</el-radio-button>
          </el-radio-group>
        </el-form-item>
        <el-form-item label="名称">
          <el-input v-model="form.name" :placeholder="providerInfo.label" maxlength="40" />
        </el-form-item>
        <el-form-item label="API Key" :required="!editingKey">
          <el-input
            v-model="form.apiKey"
            type="password"
            show-password
            clearable
            autocomplete="off"
            :placeholder="editingKey ? '留空则保持原 Key 不变' : 'sk-…'"
          />
          <div v-if="form.provider === 'google'" class="field-hint">
            需在 Google Cloud 控制台启用 Text-to-Speech API 并创建 API Key
          </div>
        </el-form-item>
        <el-form-item label="API Base URL">
          <el-input v-model="form.baseUrl" clearable :placeholder="providerInfo.baseUrl" />
        </el-form-item>
        <el-form-item v-if="form.provider !== 'google'" label="模型">
          <el-select
            v-model="form.model"
            filterable
            allow-create
            default-first-option
            placeholder="选择或输入模型"
          >
            <el-option
              v-for="item in providerInfo.models"
              :key="item.id"
              :label="item.name"
              :value="item.id"
            />
          </el-select>
          <div v-if="form.provider === 'mimo'" class="field-hint">
            声音克隆 / 声音设计会自动使用 MiMo 对应的专用模型
          </div>
        </el-form-item>
        <el-form-item label="默认音色">
          <el-select
            v-model="form.defaultVoice"
            placeholder="选择音色"
            :filterable="form.provider === 'openai'"
            :allow-create="form.provider === 'openai'"
            :default-first-option="form.provider === 'openai'"
          >
            <el-option
              v-for="voice in providerInfo.voices"
              :key="voice.id"
              :label="voice.name"
              :value="voice.id"
            />
          </el-select>
          <div v-if="form.provider === 'openai'" class="field-hint">
            其他厂商可使用自定义音色 ID，填入后原样发送
          </div>
        </el-form-item>
        <el-form-item v-if="form.provider === 'mimo'" label="语气指令（可选，小说合成也会使用）">
          <el-input
            v-model="form.instruction"
            type="textarea"
            :rows="2"
            placeholder="如：用沉稳的男声，语速稍慢，娓娓道来"
          />
        </el-form-item>
        <el-form-item label="允许小说转有声">
          <el-switch v-model="form.supportsNovel" />
          <span class="switch-hint">关闭后仅在「生成语音」页可选</span>
        </el-form-item>
      </el-form>
      <template #footer>
        <div class="dialog-footer">
          <el-button :loading="testing" :disabled="saving" @click="runTest">测试</el-button>
          <div class="dialog-footer-right">
            <el-button @click="dialogVisible = false">取消</el-button>
            <el-button type="primary" :loading="saving" @click="save">保存</el-button>
          </div>
        </div>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import {
  createChannel,
  deleteChannel,
  getChannels,
  testChannel,
  updateChannel,
  type BuiltinChannel,
  type ChannelInput,
  type ChannelProvider,
  type ChannelPublic,
  type ChannelTestInput,
  type ChannelVoice,
} from '@/api/channels'
import { clearAudioStorage, getAudioStorage } from '@/api/audio'

const PROVIDER_INFO: Record<
  ChannelProvider,
  { label: string; baseUrl: string; model: string; models: ChannelVoice[]; voices: ChannelVoice[] }
> = {
  mimo: {
    label: '小米 MiMo',
    baseUrl: 'https://api.xiaomimimo.com/v1',
    model: 'mimo-v2.5-tts',
    models: [{ id: 'mimo-v2.5-tts', name: 'mimo-v2.5-tts · 基础音色' }],
    voices: [
      { id: '冰糖', name: '冰糖 · 温柔甜美' },
      { id: '茉莉', name: '茉莉 · 清新自然' },
      { id: '苏打', name: '苏打 · 活泼明快' },
      { id: '白桦', name: '白桦 · 沉稳磁性' },
      { id: 'Mia', name: 'Mia · English female' },
      { id: 'Chloe', name: 'Chloe · English female' },
      { id: 'Milo', name: 'Milo · English male' },
      { id: 'Dean', name: 'Dean · English male' },
    ],
  },
  openai: {
    label: 'OpenAI 兼容 TTS',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini-tts',
    models: [
      { id: 'gpt-4o-mini-tts', name: 'gpt-4o-mini-tts · 推荐（可指令控制）' },
      { id: 'tts-1', name: 'tts-1 · 低延迟' },
      { id: 'tts-1-hd', name: 'tts-1-hd · 高音质' },
    ],
    voices: [
      { id: 'alloy', name: 'Alloy · 中性' },
      { id: 'echo', name: 'Echo · 男声' },
      { id: 'fable', name: 'Fable · 英伦' },
      { id: 'onyx', name: 'Onyx · 低沉男声' },
      { id: 'nova', name: 'Nova · 女声' },
      { id: 'shimmer', name: 'Shimmer · 柔和女声' },
    ],
  },
  google: {
    label: 'Google Cloud TTS',
    baseUrl: 'https://texttospeech.googleapis.com',
    model: '',
    models: [],
    voices: [
      { id: 'cmn-CN-Wavenet-A', name: '普通话 · 女声 A（WaveNet）' },
      { id: 'cmn-CN-Wavenet-B', name: '普通话 · 男声 B（WaveNet）' },
      { id: 'cmn-CN-Wavenet-C', name: '普通话 · 女声 C（WaveNet）' },
      { id: 'cmn-CN-Wavenet-D', name: '普通话 · 男声 D（WaveNet）' },
      { id: 'cmn-CN-Standard-A', name: '普通话 · 女声 A（标准）' },
      { id: 'cmn-CN-Standard-B', name: '普通话 · 男声 B（标准）' },
      { id: 'cmn-CN-Standard-C', name: '普通话 · 女声 C（标准）' },
      { id: 'cmn-CN-Standard-D', name: '普通话 · 男声 D（标准）' },
      { id: 'cmn-CN-Chirp3-HD-Aoede', name: '普通话 · Chirp3 HD Aoede' },
      { id: 'cmn-CN-Chirp3-HD-Charon', name: '普通话 · Chirp3 HD Charon' },
      { id: 'cmn-CN-Chirp3-HD-Fenrir', name: '普通话 · Chirp3 HD Fenrir' },
      { id: 'cmn-CN-Chirp3-HD-Kore', name: '普通话 · Chirp3 HD Kore' },
      { id: 'cmn-CN-Chirp3-HD-Leda', name: '普通话 · Chirp3 HD Leda' },
      { id: 'cmn-CN-Chirp3-HD-Orus', name: '普通话 · Chirp3 HD Orus' },
      { id: 'cmn-CN-Chirp3-HD-Puck', name: '普通话 · Chirp3 HD Puck' },
      { id: 'cmn-CN-Chirp3-HD-Zephyr', name: '普通话 · Chirp3 HD Zephyr' },
      { id: 'cmn-TW-Wavenet-A', name: '台湾普通话 · 女声 A（WaveNet）' },
      { id: 'cmn-TW-Wavenet-B', name: '台湾普通话 · 男声 B（WaveNet）' },
      { id: 'cmn-TW-Wavenet-C', name: '台湾普通话 · 女声 C（WaveNet）' },
      { id: 'yue-HK-Wavenet-A', name: '粤语 · 女声 A（WaveNet）' },
      { id: 'yue-HK-Wavenet-B', name: '粤语 · 男声 B（WaveNet）' },
      { id: 'yue-HK-Wavenet-C', name: '粤语 · 女声 C（WaveNet）' },
      { id: 'yue-HK-Wavenet-D', name: '粤语 · 男声 D（WaveNet）' },
    ],
  },
}

const loading = ref(false)
const saving = ref(false)
const testing = ref(false)
const testKey = ref('')
const builtin = ref<BuiltinChannel[]>([])
const channels = ref<ChannelPublic[]>([])
const dialogVisible = ref(false)
const editingKey = ref('')
const builtinGoogle = ref(false)
const builtinMimo = ref(false)

const form = reactive({
  provider: 'openai' as ChannelProvider,
  name: '',
  apiKey: '',
  baseUrl: '',
  model: '',
  defaultVoice: 'alloy',
  instruction: '',
  supportsNovel: true,
})

const providerInfo = computed(() => PROVIDER_INFO[form.provider])
const providerLabel = (provider: ChannelProvider) => PROVIDER_INFO[provider]?.label || provider
const googleChannel = computed(() => channels.value.find((channel) => channel.key === 'google'))
const mimoChannel = computed(() => channels.value.find((channel) => channel.key === 'mimo'))
const customChannels = computed(() =>
  channels.value.filter((channel) => channel.key !== 'google' && channel.key !== 'mimo')
)
const googleChannelMeta = (channel: BuiltinChannel) => {
  if (!channel.configured) return '需填写 API Key 后使用'
  const detail = channel.supportsNovel ? '小说可用' : '仅生成语音'
  return `${detail} · 默认音色 ${googleChannel.value?.defaultVoice || '—'}`
}
const mimoChannelMeta = (channel: BuiltinChannel) => {
  if (!channel.configured) return '需填写 API Key 后使用'
  const detail = channel.supportsNovel ? '小说可用' : '仅生成语音'
  return `${detail} · 默认音色 ${mimoChannel.value?.defaultVoice || channel.defaultVoice || '—'}`
}
const dialogTitle = computed(() => {
  if (builtinGoogle.value) return '配置 Google Cloud TTS'
  if (builtinMimo.value) return '配置小米 MiMo'
  return editingKey.value ? '编辑渠道' : '添加渠道'
})

const load = async () => {
  loading.value = true
  try {
    const data = await getChannels()
    builtin.value = data.builtin
    channels.value = data.channels
  } catch (err) {
    ElMessage.error((err as Error).message)
  } finally {
    loading.value = false
  }
}

const resetForm = (provider: ChannelProvider = 'mimo') => {
  form.provider = provider
  form.name = ''
  form.apiKey = ''
  form.baseUrl = ''
  form.model = PROVIDER_INFO[provider].models[0]?.id || ''
  form.defaultVoice = PROVIDER_INFO[provider].voices[0].id
  form.instruction = ''
  form.supportsNovel = true
}
const openAdd = () => {
  builtinGoogle.value = false
  builtinMimo.value = false
  editingKey.value = ''
  resetForm('openai')
  dialogVisible.value = true
}
const openEdit = (channel: ChannelPublic) => {
  builtinGoogle.value = false
  builtinMimo.value = false
  editingKey.value = channel.key
  form.provider = channel.provider
  form.name = channel.name
  form.apiKey = ''
  form.baseUrl = channel.baseUrl
  form.model = channel.model
  form.defaultVoice = channel.defaultVoice
  form.instruction = channel.instruction
  form.supportsNovel = channel.supportsNovel
  dialogVisible.value = true
}
const openBuiltinGoogle = () => {
  builtinMimo.value = false
  builtinGoogle.value = true
  const channel = googleChannel.value
  if (channel) {
    editingKey.value = channel.key
    form.provider = 'google'
    form.name = channel.name
    form.apiKey = ''
    form.baseUrl = channel.baseUrl
    form.model = channel.model
    form.defaultVoice = channel.defaultVoice
    form.instruction = ''
    form.supportsNovel = channel.supportsNovel
  } else {
    editingKey.value = ''
    resetForm('google')
    form.name = 'Google Cloud TTS'
  }
  dialogVisible.value = true
}
const openBuiltinMimo = () => {
  builtinGoogle.value = false
  builtinMimo.value = true
  const channel = mimoChannel.value
  if (channel) {
    editingKey.value = channel.key
    form.provider = 'mimo'
    form.name = channel.name
    form.apiKey = ''
    form.baseUrl = channel.baseUrl
    form.model = channel.model
    form.defaultVoice = channel.defaultVoice
    form.instruction = channel.instruction
    form.supportsNovel = channel.supportsNovel
  } else {
    editingKey.value = ''
    resetForm('mimo')
    form.name = '小米 MiMo'
  }
  dialogVisible.value = true
}
const openBuiltin = (channel: BuiltinChannel) => {
  if (channel.provider === 'mimo') openBuiltinMimo()
  else if (channel.provider === 'google') openBuiltinGoogle()
}

const save = async () => {
  saving.value = true
  try {
    const input: ChannelInput = {
      name: form.name.trim() || undefined,
      provider: form.provider,
      baseUrl: form.baseUrl.trim() || undefined,
      model: form.model.trim() || undefined,
      defaultVoice: form.defaultVoice,
      instruction: form.provider === 'mimo' ? form.instruction.trim() : '',
      supportsNovel: form.supportsNovel,
    }
    if (form.apiKey.trim()) input.apiKey = form.apiKey.trim()
    if (builtinGoogle.value) await updateChannel('google', input)
    else if (builtinMimo.value) await updateChannel('mimo', input)
    else if (editingKey.value) await updateChannel(editingKey.value, input)
    else await createChannel(input)
    ElMessage.success('渠道已保存')
    dialogVisible.value = false
    await load()
  } catch (err) {
    ElMessage.error((err as Error).message)
  } finally {
    saving.value = false
  }
}

const runTest = async () => {
  testing.value = true
  try {
    const input: ChannelTestInput = {
      key: builtinGoogle.value ? 'google' : builtinMimo.value ? 'mimo' : editingKey.value || undefined,
      provider: form.provider,
      apiKey: form.apiKey.trim() || undefined,
      baseUrl: form.baseUrl.trim() || undefined,
      model: form.model.trim() || undefined,
      defaultVoice: form.defaultVoice,
      instruction: form.provider === 'mimo' ? form.instruction.trim() : undefined,
    }
    const data = await testChannel(input)
    ElMessage.success(`测试成功，已生成 ${(data.size / 1024).toFixed(1)} KB 音频`)
  } catch (err) {
    ElMessage.error((err as Error).message)
  } finally {
    testing.value = false
  }
}

const testSaved = async (key: string) => {
  testKey.value = key
  try {
    const data = await testChannel({ key })
    ElMessage.success(`测试成功，已生成 ${(data.size / 1024).toFixed(1)} KB 音频`)
  } catch (err) {
    ElMessage.error((err as Error).message)
  } finally {
    testKey.value = ''
  }
}

const remove = async (channel: ChannelPublic) => {
  try {
    await ElMessageBox.confirm(
      `删除渠道「${channel.name}」？已保存的 API Key 也会一并删除。`,
      '删除渠道',
      { confirmButtonText: '删除', cancelButtonText: '取消', type: 'warning' }
    )
  } catch {
    return
  }
  try {
    await deleteChannel(channel.key)
    ElMessage.success('已删除')
    await load()
  } catch (err) {
    ElMessage.error((err as Error).message)
  }
}

const audioStorage = reactive({ files: 0, bytes: 0 })
const storageLoading = ref(false)
const clearingAudio = ref(false)

const formatSize = (bytes: number) => {
  if (!bytes) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB']
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)))
  return `${(bytes / 1024 ** i).toFixed(1)} ${units[i]}`
}

const loadAudioStorage = async () => {
  storageLoading.value = true
  try {
    Object.assign(audioStorage, await getAudioStorage())
  } catch (err) {
    ElMessage.error((err as Error).message)
  } finally {
    storageLoading.value = false
  }
}

const clearAudio = async () => {
  try {
    await ElMessageBox.confirm(
      '将删除 audio 目录下所有试听 / 生成的 mp3、字幕与分段临时文件（保留分段缓存），删除后不可恢复。生成任务进行中请勿清理。',
      '清理生成音频',
      { confirmButtonText: '清理', cancelButtonText: '取消', type: 'warning' }
    )
  } catch {
    return
  }
  clearingAudio.value = true
  try {
    const removed = await clearAudioStorage()
    ElMessage.success(`已清理 ${removed.files} 个文件，释放 ${formatSize(removed.bytes)}`)
    await loadAudioStorage()
  } catch (err) {
    ElMessage.error((err as Error).message)
  } finally {
    clearingAudio.value = false
  }
}

onMounted(() => {
  load()
  loadAudioStorage()
})
</script>

<style scoped lang="less">
.settings-page {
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
  margin-bottom: 22px;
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
.section-title {
  margin: 22px 0 10px;
  font-size: 14px;
  font-weight: 500;
  color: var(--ev-text);
}
.channel-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.channel-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 14px 16px;
  border: 1px solid var(--ev-border, #e8e8e8);
  border-radius: 10px;
  background: var(--ev-panel, #fff);
  &.builtin {
    background: #fafafa;
  }
}
.channel-main {
  min-width: 0;
}
.channel-name {
  display: flex;
  align-items: center;
  gap: 8px;
  font-weight: 500;
  color: var(--ev-text);
}
.channel-meta {
  margin-top: 4px;
  font-size: 12.5px;
  color: var(--ev-text-muted, #6b7280);
  word-break: break-all;
}
.channel-actions {
  flex-shrink: 0;
  display: flex;
  gap: 4px;
}
.empty {
  padding: 28px 16px;
  text-align: center;
  color: var(--ev-text-muted, #6b7280);
  border: 1px dashed var(--ev-border, #e8e8e8);
  border-radius: 10px;
  p {
    margin: 0;
  }
}
.storage-hint {
  margin-top: 18px;
  font-size: 12.5px;
  color: var(--ev-text-muted, #6b7280);
}
.switch-hint {
  margin-left: 10px;
  font-size: 12.5px;
  color: var(--ev-text-muted, #6b7280);
}
.field-hint {
  margin-top: 6px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--ev-text-muted, #6b7280);
}
.dialog-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.dialog-footer-right {
  display: flex;
  gap: 12px;
}
</style>
