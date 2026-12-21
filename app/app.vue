<script setup lang="ts">
const devTarget = import.meta.dev ? useRuntimeConfig().public.hsdManagedDev : undefined;
</script>

<template>
  <div v-if="devTarget?.environment" role="status" class="px-4 py-2 text-center text-sm font-semibold text-white"
    :class="devTarget.environment === 'production' ? 'bg-red-800' : 'bg-blue-800'">
    {{ devTarget.environment === 'production' ? '生产 · 真实数据 · 业务只读' : '共享测试 · 合成数据' }}
    · {{ devTarget.version }}
  </div>
  <NuxtLayout>
    <NuxtPage />
  </NuxtLayout>
  <ReleaseUpdateNotice />
</template>
