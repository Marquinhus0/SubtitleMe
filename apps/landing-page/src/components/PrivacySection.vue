<script setup lang="ts">
import { DOC_LINKS, PRIVACY_PILLARS } from '../data/siteContent';

const baseUrl = import.meta.env.BASE_URL;
</script>

<template>
  <section id="privacidade" class="section">
    <div class="container">
      <div class="section-header">
        <span class="section-kicker">Privacidade e segurança</span>
        <h2 class="section-title">Processamento local no seu dispositivo, sem telemetria.</h2>
        <p class="section-lead">
          O SubtitleMe adota arquitetura local-first nos dois produtos: na Chrome Extension, preferências
          ficam em <code class="mono">chrome.storage.local</code>, legendas importadas ficam no
          <code class="mono">IndexedDB</code> e eventos do player/hostname são lidos apenas em memória
          enquanto a aba está ativa — sem armazenamento remoto nem envio externo. No Stremio Addon, o
          Companion opera exclusivamente em <code class="mono">127.0.0.1</code>.
        </p>
      </div>

      <div class="privacy-grid">
        <article v-for="pillar in PRIVACY_PILLARS" :key="pillar.title" class="card privacy-card">
          <h3 class="privacy-title">{{ pillar.title }}</h3>
          <p class="privacy-desc">{{ pillar.description }}</p>
        </article>
      </div>

      <div class="privacy-note">
        <p>
          Consulte a política oficial hospedada da Chrome Extension ou a documentação técnica de
          segurança do Stremio Addon:
        </p>
        <div class="privacy-actions">
          <a :href="`${baseUrl}privacy-policy/`" class="btn btn--primary btn--sm">
            Política de Privacidade (Chrome)
          </a>
          <a
            :href="DOC_LINKS.privacy"
            target="_blank"
            rel="noopener noreferrer"
            class="btn btn--secondary btn--sm"
          >
            Privacidade e Segurança (Stremio) &rarr;
          </a>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.privacy-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 20px;
  margin-bottom: 24px;
}

.privacy-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.privacy-title {
  margin: 0;
  font-size: 1.08rem;
  color: var(--color-text-primary);
}

.privacy-desc {
  margin: 0;
  font-size: 0.94rem;
  color: var(--color-text-secondary);
}

.privacy-note {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 18px 22px;
  border-radius: var(--radius-md);
  background-color: var(--color-bg-surface);
  border: 1px solid var(--color-border-subtle);
}

.privacy-note p {
  margin: 0;
  font-size: 0.94rem;
  color: var(--color-text-secondary);
}

.privacy-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
}

@media (max-width: 720px) {
  .privacy-grid {
    grid-template-columns: 1fr;
  }
}
</style>
