<script setup lang="ts">
withDefaults(defineProps<{
  title: string;
  labelledBy: string;
  panelClass?: string;
}>(), {
  panelClass: '',
});
</script>

<template>
  <section
    class="batch-panel dialog-shell"
    :class="panelClass"
    role="dialog"
    aria-modal="true"
    :aria-labelledby="labelledBy"
  >
    <header class="batch-head">
      <span :id="labelledBy">{{ title }}</span>
      <slot name="header-trailing" />
    </header>
    <div class="dialog-shell__body">
      <slot />
    </div>
    <footer class="batch-actions">
      <slot name="actions" />
    </footer>
  </section>
</template>
