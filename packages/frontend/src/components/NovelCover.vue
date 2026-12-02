<template>
  <div class="novel-cover" :class="size" :style="coverStyle">
    <span class="cover-title">{{ title }}</span>
    <span v-if="author" class="cover-author">{{ author }}</span>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'

const props = withDefaults(defineProps<{ seed: string; title: string; author?: string; size?: 'md' | 'lg' }>(), {
  author: '',
  size: 'md',
})

const hue = computed(() => {
  let hash = 0
  for (const char of props.seed) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  return hash % 360
})

const coverStyle = computed(() => ({
  background: `linear-gradient(150deg, hsl(${hue.value} 48% 46%) 0%, hsl(${(hue.value + 38) % 360} 55% 30%) 100%)`,
}))
</script>

<style scoped lang="less">
.novel-cover {
  position: relative;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  aspect-ratio: 3 / 4;
  width: 100%;
  padding: 12px;
  border-radius: 8px;
  color: #fff;
  overflow: hidden;
  box-shadow: inset -10px 0 18px -12px rgba(0, 0, 0, 0.55), 0 6px 14px -8px rgba(0, 0, 0, 0.5);
  &::after {
    content: '';
    position: absolute;
    inset: 0 auto 0 0;
    width: 6px;
    background: rgba(255, 255, 255, 0.14);
  }
  &.lg {
    max-width: 148px;
    padding: 14px;
    .cover-title {
      font-size: 17px;
      -webkit-line-clamp: 6;
    }
  }
}
.cover-title {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 4;
  overflow: hidden;
  font-size: 15px;
  font-weight: 600;
  line-height: 1.4;
  letter-spacing: 1px;
  word-break: break-all;
  text-shadow: 0 1px 3px rgba(0, 0, 0, 0.35);
}
.cover-author {
  font-size: 11px;
  opacity: 0.85;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
