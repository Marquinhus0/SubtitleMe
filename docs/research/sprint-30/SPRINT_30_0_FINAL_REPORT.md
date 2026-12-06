# SPRINT 30.0 — RELATÓRIO FINAL (RESUMO EXECUTIVO)

**Projeto:** SubtitleMe (`Marquinhus0/SubtitleMe`)  
**Projeto de Referência:** RosettaSubs (`mwatney-mars/rosettasubs` v1.1.6)  
**Componente:** Stremio Addon  
**Tipo:** Technical Research / Architecture Audit  
**Modo:** STRICT READ-ONLY  
**Veredito:** `AUDIT_COMPLETE`

---

## 1. RESUMO EXECUTIVO

A auditoria direta do código-fonte de ambos os projetos confirmou que **a arquitetura central do SubtitleMe já é superior à do RosettaSubs nos pilares de segurança, sincronização temporal bilíngue, merge de timeline, seleção multi-par e isolamento de domínio**. Não há justificativa técnica para substituir qualquer componente central do SubtitleMe.

Por outro lado, a inspeção do RosettaSubs revelou **oportunidades seletivas e de alto retorno** para fortalecer o SubtitleMe — incluindo um bug/gap real imediato (os provedores HTTP do Stremio addon não utilizam `decodeSubtitleBytes()`, já pronto no monorepo), melhorias de resiliência de rede (ordenação alfabética de query params para o Cloudflare da OpenSubtitles v1, singleflight, negative cache de URLs mortas e circuit breaker de cota), refinamentos pontuais no `release-similarity.ts` e a viabilidade de um provedor **SubDL opt-in (BYOK)** acompanhado de extração `.zip` endurecida.

---

## 2. PRINCIPAIS DESCOBERTAS VERIFICADAS NO CÓDIGO

1. **Wyzie não é "keyless" em produção**: ao contrário do `README.md` do RosettaSubs, `src/providers/wyzie.ts:157-163` exige `WYZIE_API_KEY` e cai imediatamente em `https://opensubtitles-v3.strem.io` quando a chave falta ou retorna `401`/`403`. Como o SubtitleMe **já possui** `StremioOpenSubtitlesV3Provider`, integrar Wyzie não traz ganho que justifique a dependência de terceiros sem SLA.
2. **SubDL é viável e se encaixa melhor no modelo local do SubtitleMe**: `api.subdl.com/api/v1/subtitles` + `dl.subdl.com` impõe cota de ~300 downloads/dia por IP, o que pressiona servidores públicos como o RosettaSubs, mas funciona muito bem no modelo local (`127.0.0.1`) e BYOK do SubtitleMe — exigindo apenas um extrator `.zip` seguro em memória.
3. **Bug real de encoding no Stremio Addon do SubtitleMe**: `packages/subtitle-parser/src/encoding.ts` (`decodeSubtitleBytes`) já suporta UTF-8, UTF-16LE/BE e Windows-1252, porém `opensubtitles-discovery-provider.ts:477`, `stremio-opensubtitles-v3-provider.ts:224` e `subtitle-sync-provider.ts:315` usam `res.text()` (UTF-8 fixo).
4. **Riscos de segurança no RosettaSubs que o SubtitleMe NÃO deve adotar**: tokens base64url não assinados com URL arbitrária (SSRF em `/sub/:token`), chaves de API (`osKey`, `aiApiKey`) em texto claro na URL, ausência de limite de tamanho de download e `zlib.inflateRawSync()` sem proteção contra ZIP bomb.
5. **Licenciamento do RosettaSubs**: `package.json:24` declara `"license": "MIT"`, mas não há arquivo `LICENSE` no repositório (`licenseInfo: null`). Nenhuma linha de código foi ou deve ser copiada; todas as evoluções serão implementações independentes.

---

## 3. DECISÕES TÉCNICAS RECOMENDADAS

| Decisão | Recomendação | Justificativa |
|---|---|---|
| **Manter core de matching, auto-sync e merge do SubtitleMe** | **APROVAR** | `auto-sync.ts` (FPS + RANSAC + snapping 380ms), `mergeSubtitleTracks` e `selectRankedCandidatePairs` superam amplamente o `mergeDualSrt` e `selectBestCompanion` do RosettaSubs. |
| **Corrigir encoding + hardening de rede (P0)** | **APROVAR (IMEDIATO)** | Alto impacto com baixo risco; resolve corrupção de acentos, reduz redirects `301` na OpenSubtitles v1 e evita martelar cotas/URLs mortas. |
| **Integrar Wyzie Provider** | **REJEITAR / ADIAR** | Requer API key não-oficial, sem SLA, e seu fallback real (OSv3) já existe no SubtitleMe. |
| **Integrar SubDL Provider opt-in (BYOK) + ZIP seguro (P1)** | **APROVAR (CONDICIONADO A ZIP SEGURO)** | Amplia cobertura de legendas respeitando privacidade e arquitetura AES-256-GCM + OS Key Vault do SubtitleMe. |
| **Evoluir `release-similarity.ts` e sanidade pós-parse (P2)** | **APROVAR** | Corrige falso positivo `-DL` como release group, penaliza `CAM`/`SCR` sem filename e evita entregar pares com `syncPercent` crítico. |
| **Adicionar parser de entrada `.ass`/`.ssa` (P3)** | **APROVAR (BAIXA PRIORIDADE)** | Complementa SubDL e animes sem impactar o core atual. |

---

## 4. PENDÊNCIAS E VALIDAÇÕES FUTURAS

- Validar formalmente os Termos de Uso atuais da SubDL API (`api.subdl.com`) para uso em aplicativo desktop/local BYOK antes de iniciar a Sprint 30.2.
- Definir se `SubtitleFormat` em `@subtitleme/shared-types` será ampliado para incluir `'ass'` na entrada ou se `.ass`/`.ssa` será normalizado na fronteira do parser (decisão para Sprint 30.4).
- Atualizar `docs/SUBTITLE_DISCOVERY_ARCHITECTURE.md` em sprint futura de documentação para refletir `StremioOpenSubtitlesV3Provider`, `SubtitleSyncAddonProvider` e `auto-sync.ts`.

---

## 5. PRÓXIMA SPRINT RECOMENDADA

**Sprint 30.1 (Prioridade P0 — Confiabilidade, Encoding e Hardening de Provedores):**
1. Conectar `decodeSubtitleBytes()` + leitura com limite de bytes em `opensubtitles-discovery-provider.ts`, `stremio-opensubtitles-v3-provider.ts` e `subtitle-sync-provider.ts`.
2. Ordenar alfabeticamente query params e validar `videoHash` hex (16 chars) em `opensubtitles-discovery-provider.ts`; corrigir `isHash` para `entry.m === 'h'` em `stremio-opensubtitles-v3-provider.ts`.
3. Adicionar singleflight, cache de busca TTL curto (somente provedores externos), `deadUrlCache` e circuit breaker de `401`/`403`/`429` em memória.

---

## 6. ENTREGÁVEIS PRODUZIDOS EM `docs/research/sprint-30/`

1. `SPRINT_30_0_ROSETTASUBS_AUDIT_REPORT.md` — Auditoria detalhada Fase A (SubtitleMe) e Fase B (RosettaSubs).
2. `SPRINT_30_0_FEATURE_COMPARISON.md` — Matriz comparativa das 20 capacidades, classificações e gaps.
3. `SPRINT_30_0_PROVIDER_INTEGRATION_ANALYSIS.md` — Análise D1 (Wyzie), D2 (SubDL), D5 (Formatos/ZIP) e Fase E (Riscos e Segurança).
4. `SPRINT_30_0_RELEASE_MATCHING_ANALYSIS.md` — Comparação D3 (Release Matching com exemplos sintéticos) e D4 (Seleção de Pares Bilíngues).
5. `SPRINT_30_0_INTEGRATION_ROADMAP.md` — Roadmap priorizado P0–P3 com arquivos afetados, riscos, testes, aceite e rollback.
6. `SPRINT_30_0_FINAL_REPORT.md` — Este resumo executivo.

---

## 7. CONFIRMAÇÃO DE CONFORMIDADE (STRICT READ-ONLY)

Confirmação explícita das regras inegociáveis da Sprint 30.0:
- **Nenhuma implementação funcional foi executada.**
- **Nenhum arquivo de código, configuração, teste ou documentação existente foi modificado.**
- **Nenhuma dependência foi instalada e `package.json` / lockfiles permaneceram intocados.**
- **Nenhuma operação Git de escrita (commit, push, merge, rebase, tag) foi executada.**
- **Nenhum release, deploy ou alteração de produção foi realizado.**
- **Nenhum código do RosettaSubs foi copiado.**
- **Apenas os 6 documentos obrigatórios de pesquisa foram criados em `docs/research/sprint-30/`.**
