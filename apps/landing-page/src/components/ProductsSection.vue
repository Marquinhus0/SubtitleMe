<script setup lang="ts">
import {
  CHROME_EXTENSION_INFO,
  DOC_LINKS,
  RELEASE_INFO,
  STREMIO_PRODUCT_SUMMARY,
} from '../data/siteContent';

const baseUrl = import.meta.env.BASE_URL;
</script>

<template>
  <section id="produtos" class="section" aria-labelledby="produtos-heading">
    <div class="container">
      <div class="section-header">
        <span class="section-kicker">Dois produtos independentes</span>
        <h2 id="produtos-heading" class="section-title">
          Escolha o SubtitleMe para o seu navegador ou para o Stremio Desktop.
        </h2>
        <p class="section-lead">
          Ambos compartilham a mesma filosofia local-first, sem contas e sem telemetria, mas possuem
          arquiteturas, versões e capacidades independentes.
        </p>
      </div>

      <div class="products-grid">
        <!-- Produto 1: Chrome Extension v1.0.0 -->
        <article class="card product-card">
          <div class="product-top">
            <div>
              <span class="product-kicker mono">Produto 1 · Manifest V3</span>
              <h3 class="product-title">SubtitleMe Chrome Extension</h3>
            </div>
            <span class="badge badge--partial">{{ CHROME_EXTENSION_INFO.statusLabel }}</span>
          </div>

          <p class="product-desc">
            Extensão de navegador (<strong>v{{ CHROME_EXTENSION_INFO.version }}</strong>) para exibir
            duas faixas de legenda simultaneamente sobre players HTML5 compatíveis, com interface em
            Português (Brasil) e Inglês.
          </p>

          <ul class="product-list">
            <li v-for="item in CHROME_EXTENSION_INFO.highlights" :key="item">
              {{ item }}
            </li>
          </ul>

          <div class="product-notice" role="note">
            <strong>Aviso de compatibilidade:</strong>
            {{ CHROME_EXTENSION_INFO.compatibilityNotice }}
          </div>

          <p class="product-status-note">
            Distribuição atualmente restrita a testers na Chrome Web Store (abertura pública sujeita
            à decisão do proprietário).
          </p>

          <div class="product-actions">
            <a
              :href="DOC_LINKS.chromeUserGuide"
              target="_blank"
              rel="noopener noreferrer"
              class="btn btn--secondary btn--sm"
            >
              Guia do Usuário
            </a>
            <a
              :href="DOC_LINKS.chromeCompatibility"
              target="_blank"
              rel="noopener noreferrer"
              class="btn btn--secondary btn--sm"
            >
              Compatibilidade
            </a>
            <a :href="`${baseUrl}privacy-policy/`" class="btn btn--secondary btn--sm">
              Política de Privacidade
            </a>
          </div>
        </article>

        <!-- Produto 2: Stremio Addon v1.0.1 -->
        <article class="card product-card">
          <div class="product-top">
            <div>
              <span class="product-kicker mono">Produto 2 · Local Companion (127.0.0.1)</span>
              <h3 class="product-title">SubtitleMe Stremio Addon</h3>
            </div>
            <span class="badge badge--valid">GA {{ RELEASE_INFO.tag }} · Disponível</span>
          </div>

          <p class="product-desc">
            Addon + Local Companion (<strong>v{{ RELEASE_INFO.version }}</strong>) que combina duas
            legendas em uma única faixa bilíngue sincronizada para o <strong>Stremio Desktop</strong>.
          </p>

          <ul class="product-list">
            <li v-for="item in STREMIO_PRODUCT_SUMMARY.highlights" :key="item">
              {{ item }}
            </li>
          </ul>

          <div class="product-notice product-notice--neutral" role="note">
            <strong>Ambiente validado:</strong>
            {{ STREMIO_PRODUCT_SUMMARY.environmentNote }}
          </div>

          <p class="product-status-note">
            Release standalone oficial publicada no GitHub Releases com verificação SHA-256.
          </p>

          <div class="product-actions">
            <a href="#instalacao" class="btn btn--primary btn--sm">
              Instalar Stremio {{ RELEASE_INFO.tag }}
            </a>
            <a
              :href="DOC_LINKS.userGuide"
              target="_blank"
              rel="noopener noreferrer"
              class="btn btn--secondary btn--sm"
            >
              Guia do Stremio
            </a>
          </div>
        </article>
      </div>
    </div>
  </section>
</template>

<style scoped>
.products-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 24px;
  align-items: stretch;
}

.product-card {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.product-top {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
}

.product-kicker {
  display: block;
  font-size: 0.76rem;
  font-weight: 600;
  color: var(--color-accent-mint);
  margin-bottom: 4px;
}

.product-title {
  margin: 0;
  font-size: 1.22rem;
  color: var(--color-text-primary);
}

.product-desc {
  margin: 0;
  font-size: 0.94rem;
  color: var(--color-text-secondary);
}

.product-list {
  margin: 0;
  padding-left: 18px;
  display: flex;
  flex-direction: column;
  gap: 7px;
  font-size: 0.91rem;
  color: var(--color-text-secondary);
}

.product-list li::marker {
  color: var(--color-accent-mint);
}

.product-notice {
  padding: 12px 14px;
  border-radius: var(--radius-sm);
  background-color: var(--color-status-warning-bg);
  border: 1px solid var(--color-status-warning-border);
  font-size: 0.84rem;
  color: var(--color-text-primary);
}

.product-notice--neutral {
  background-color: var(--color-bg-elevated);
  border-color: var(--color-border-strong);
  color: var(--color-text-secondary);
}

.product-status-note {
  margin: auto 0 0;
  font-size: 0.83rem;
  color: var(--color-text-muted);
}

.product-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
}

@media (max-width: 860px) {
  .products-grid {
    grid-template-columns: 1fr;
  }
}
</style>
