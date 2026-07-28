/**
 * Static-shape validation for `.github/workflows/publish.yml` + `.trivyignore`.
 *
 * After the org-standardization convergence, the image build/scan/sign logic lived in the shared
 * reusable `loopscale/build-publish.yml`; `publish.yml` was a thin caller. Desde 2026-07-27 (#156) a
 * delegação aponta para uma CÓPIA VENDORIZADA local — este repo migrou para a org `getloopscale` e o
 * GitHub não compartilha reusable PRIVADO cross-owner, então a chamada ao `loopscale` (que segue em
 * `getloopscale`) falhava no parse do workflow.
 *
 * ESTES TESTES SÃO O ALARME CONTRA A CÓPIA VIRAR PERMANENTE. Quando `getloopscale/loop-runtime` migrar para
 * `getloopscale`: volte o `uses:` para o reusable, APAGUE `.github/workflows/build-publish.yml` e
 * atualize os três testes abaixo no MESMO commit. Se um andar sem o outro, isto fica vermelho.
 *
 * @see deps-audit-golden-rule.md § Severity rubric (EC-43 Trivy gate) + EC-44 (permissions)
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, test } from 'vitest';

const REPO_ROOT = resolve(fileURLToPath(import.meta.url), '../../..');
const WORKFLOW_PATH = resolve(REPO_ROOT, '.github/workflows/publish.yml');
const TRIVYIGNORE_PATH = resolve(REPO_ROOT, '.trivyignore');

const workflowText = (): string => readFileSync(WORKFLOW_PATH, 'utf-8');

describe('publish workflow (caller of the reusable build-publish) + .trivyignore', () => {
  test('declares permissions: packages: write (EC-44)', () => {
    expect(readFileSync(WORKFLOW_PATH, 'utf-8')).toMatch(/permissions:\s*[\s\S]*?packages:\s*write/);
  });

  test('declares permissions: contents: read (EC-44)', () => {
    expect(readFileSync(WORKFLOW_PATH, 'utf-8')).toMatch(/permissions:\s*[\s\S]*?contents:\s*read/);
  });

  test('grants id-token: write for keyless cosign OIDC', () => {
    expect(readFileSync(WORKFLOW_PATH, 'utf-8')).toMatch(/id-token:\s*write/);
  });

  test('delegates to the VENDORED local build-publish, requesting the Trivy gate (EC-43)', () => {
    const yaml = readFileSync(WORKFLOW_PATH, 'utf-8');
    // Era `getloopscale/loop-runtime/.github/workflows/build-publish.yml@`. Passou a ser a cópia LOCAL em
    // 2026-07-27 (#156): este repo foi para a org `getloopscale` e o GitHub não compartilha reusable
    // PRIVADO cross-owner, então a chamada ao `loopscale` falhava no parse do workflow.
    expect(yaml).toMatch(/uses:\s*\.\/\.github\/workflows\/build-publish\.yml/);
    expect(yaml).toMatch(/trivy:\s*true/);
    // `loopmem`, o nome do repositorio — padrao dos irmaos (looptrace ->
    // looptrace, looprag -> looprag, loopdb -> loopdb). Era `loopmem` ate
    // 2026-07-28.
    //
    // A segunda assercao existe porque o consumidor critico deste nome esta FORA
    // deste repo: o reconciliador do host (dev/loopmem/reconcile.sh). Voltar
    // para `loopmem` aqui nao quebraria build nem push — so faria o host parar de
    // receber versao nova, convergindo para sempre na ultima imagem antiga, sem
    // erro algum.
    expect(yaml).toMatch(/image:\s*loopmem\b/);
    expect(yaml, 'o nome antigo nao pode voltar em silencio').not.toMatch(/image:\s*loopmem\b/);
  });

  test('test_gaps_conhecidos_tem_dono_e_razao', () => {
    // T4.4 — a auditoria deixou pontos ABERTOS de proposito (fora de escopo,
    // dependentes de terceiro, ou sem evidencia para decidir). Um documento de
    // gaps so vale se cada linha disser QUEM decide e POR QUE nao foi fechado
    // agora; sem isso vira lista de desculpas que ninguem cobra.
    //
    // O gate e estrutural: toda linha de tabela da secao de gaps precisa das
    // colunas preenchidas. Nao julga o conteudo — julga que o conteudo existe.
    const doc = readFileSync(resolve(REPO_ROOT, 'docs/devops-audit-known-gaps.md'), 'utf-8');
    const rows = doc
      .split('\n')
      .filter((l) => l.trim().startsWith('|') && l.includes('|'))
      .filter((l) => !/^\s*\|[\s|:-]+\|\s*$/.test(l))
      .filter((l) => !/\bGap\b.*\bDono\b/.test(l));
    expect(rows.length, 'a tabela de gaps nao pode estar vazia').toBeGreaterThan(3);

    // F-xval-3 — cada gap tem de citar o ID do achado da auditoria que o originou.
    // Sem o ID, ninguem consegue ligar "o que ficou aberto" a "o que a auditoria
    // encontrou": a proxima auditoria re-descobre tudo do zero e o documento vira
    // prosa solta em vez de rastro.
    const ids = doc.match(/DO-D\d[0-9A-Za-z-]+/g) ?? [];
    expect(new Set(ids).size, 'gaps sem ID de achado da auditoria').toBeGreaterThanOrEqual(4);
    for (const row of rows) {
      const cells = row.split('|').slice(1, -1).map((c) => c.trim());
      expect(cells.length, `linha com colunas faltando: ${row}`).toBe(4);
      for (const cell of cells) {
        expect(cell.length, `celula vazia em: ${row}`).toBeGreaterThan(0);
      }
    }
  });

  test('test_compose_aponta_para_o_registry_que_publicamos', () => {
    // T4.3 — o compose de producao trazia por default `getloopscale/loop-mem:0.2.0`,
    // uma coordenada de Docker Hub. Medido em 2026-07-28:
    //   docker.io/getloopscale/loop-mem:0.2.0   NAO RESOLVE
    //   ghcr.io/getloopscale/loop-mem:latest  RESOLVE
    //   secrets DOCKERHUB_USERNAME / DOCKERHUB_TOKEN  NAO EXISTEM
    //
    // O push para Docker Hub nunca aconteceu e nao pode acontecer — sem
    // credencial, o passo e pulado em silencio. Quem seguia o compose recebia
    // `manifest unknown`. Caminho documentado que nunca foi percorrido e PIOR que
    // caminho ausente: parece testado.
    //
    // O gate: a coordenada da NOSSA imagem tem de sair do mesmo registry para
    // onde o publish empurra. Imagem de terceiro (pgvector) e outro assunto.
    const compose = readFileSync(resolve(REPO_ROOT, 'docker-compose.prod.yaml'), 'utf-8');
    const ours = compose
      .split('\n')
      .filter((l) => /^\s*image:/.test(l) && /loopmem|loopmem/.test(l));
    expect(ours.length, 'o compose deve referenciar a nossa imagem').toBeGreaterThan(0);
    for (const line of ours) {
      expect(line, 'default tem de sair do registry que publicamos').toMatch(
        /ghcr\.io\/getloopscale\/loopmem/,
      );
    }
    // E o workflow nao pode declarar um canal Docker Hub que nunca publicou.
    expect(readFileSync(WORKFLOW_PATH, 'utf-8')).not.toMatch(/dockerhub_image\s*:/);
  });

  test('test_tamanho_da_imagem_declara_qual_eixo', () => {
    // T4.2 — os dois READMEs diziam "< 200 MB", sem eixo. Medido em 2026-07-28
    // sobre `ghcr.io/getloopscale/loop-mem:develop`:
    //   comprimido    170.5 MB  (o que o registry reporta, 23 camadas)
    //   descomprimido 541.0 MB  (o que `docker images` mostra no disco)
    //
    // A afirmacao nao era FALSA — era ambigua no eixo que importa para quem puxa
    // a imagem, com um fator de 3,2x entre as duas leituras. Um numero de tamanho
    // sem eixo declarado deixa o leitor provisionar disco pelo numero errado.
    for (const f of ['README.md', 'README.pt-BR.md']) {
      const doc = readFileSync(resolve(REPO_ROOT, f), 'utf-8');
      for (const line of doc.split('\n')) {
        // So linhas que falam do tamanho da IMAGEM. Um limite de corpo de
        // requisicao ("1 MB body cap") tambem casa `N MB` e nao tem eixo
        // comprimido/descomprimido — exigir o eixo dele seria ruido.
        if (!/\d+\s*MB/.test(line)) continue;
        if (!/\bimage\b|\bimagem\b|distroless/i.test(line)) continue;
        expect(line, `${f}: numero de tamanho sem eixo declarado`).toMatch(
          /comprimid|compress|descomprimid|uncompress|no disco|on disk/i,
        );
      }
    }
  });

  test('test_build_nao_recebe_credencial_que_nao_usa', () => {
    // T4.1 — o build recebia `GOMOD_TOKEN` como segredo do BuildKit. Medido:
    //   - o Dockerfile NUNCA monta `--mount=type=secret,id=gomod_token`
    //   - nao existe `go.mod` em lugar nenhum deste repositorio
    //
    // O proprio comentario do input revelava a origem — leitura cross-repo de um
    // modulo Go privado. Esta copia foi vendorizada de um reusable escrito para
    // um repo Go; a credencial veio junto e nunca teve consumidor aqui.
    //
    // Credencial entregue a um passo que nao a usa e superficie sem contrapartida:
    // fica disponivel a QUALQUER `RUN` do build e a qualquer camada que o
    // Dockerfile venha a ganhar depois, sem que ninguem tenha decidido isso.
    const vendored = readFileSync(resolve(REPO_ROOT, '.github/workflows/build-publish.yml'), 'utf-8');
    const caller = readFileSync(WORKFLOW_PATH, 'utf-8');
    // Casa a CHAVE/atribuicao YAML, nao a palavra. O ledger do cabecalho CITA
    // `GOMOD_TOKEN` para explicar por que ele foi removido — documentacao util,
    // e proibir a palavra empurraria a explicacao para fora do arquivo. Quarta
    // ocorrencia desta licao nesta sessao.
    expect(vendored, 'segredo Go num repo sem go.mod').not.toMatch(
      /^\s*GOMOD_TOKEN\s*:|^\s*gomod_token\s*=/m,
    );
    expect(caller, 'o chamador tambem nao pode repassa-lo').not.toMatch(/GOMOD_TOKEN/);
  });

  test('test_release_nao_escreve_no_cache_compartilhado', () => {
    // T3.3 — os dois canais dividiam UM escopo de cache (`scope=inputs.image`),
    // com frequencia e tamanho muito diferentes:
    //   develop  — todo push, amd64, quente
    //   tag      — raro, multi-arch, export mode=max (grande)
    //
    // O cache do GHA tem teto por repositorio e despeja por LRU. O export raro e
    // grande da release despeja as camadas quentes do develop; os builds de
    // develop passam a rodar frios — exatamente o custo que o cache existia para
    // evitar, numa frota cobrada por MINUTO. E a entrada escrita pela release
    // quase certamente e despejada antes da proxima tag, entao o upload e pago
    // sem nunca ser lido.
    //
    // LER continua sempre (a release aproveita as camadas do develop; de graca).
    // ESCREVER so fora de tag.
    const vendored = readFileSync(resolve(REPO_ROOT, '.github/workflows/build-publish.yml'), 'utf-8');
    const exports = vendored.match(/^\s*cache-to:.*$/gm) ?? [];
    expect(exports.length, 'deve haver export de cache nos dois builds').toBe(2);
    for (const line of exports) {
      expect(line, 'cache-to deve ser condicional ao ref nao ser tag').toMatch(
        /refs\/tags/,
      );
    }
  });

  test('test_scanner_de_segredo_alcanca_a_prosa_que_diz_alcancar', () => {
    // F-dom-infra-1 — a T3.2 removeu `paths-ignore` do security-sast alegando
    // que prosa e onde credencial vaza por acidente. A alegacao estava certa; a
    // premissa sobre o scanner, NAO: `gitleaks dir /src/packages` nunca leu
    // prosa. README, runbook, docs/ e .claude/ ficavam fora do escopo.
    //
    // Ou seja: a remocao do filtro comprou ZERO cobertura e passou a rodar um
    // job de ~3 min em todo push so-de-docs. A correcao nao e restaurar o
    // filtro — e fazer o scanner alcancar o que eu afirmei que ele alcancava.
    // Gate cuja justificativa nao corresponde ao que ele faz e pior que gate
    // ausente: alguem le a justificativa e para de procurar.
    const sast = readFileSync(resolve(REPO_ROOT, '.github/workflows/security-sast.yml'), 'utf-8');
    const gitleaks = sast.match(/gitleaks[\s\S]{0,600}?--no-banner[^\n]*/)?.[0] ?? '';
    expect(gitleaks, 'o scan de segredo tem de partir da raiz, nao de packages/').toMatch(
      /\bdir\s+\/src\b(?!\/)/,
    );
  });

  test('test_scanner_de_segredo_nao_ignora_prosa', () => {
    // T3.2 — o security-sast roda gitleaks, um scanner de SEGREDO, e ignorava
    // `**/*.md` e `.claude/**`. Segredo colado num README ou num hook pulava o
    // scanner inteiro.
    //
    // Nao e hipotetico: prosa e justamente onde credencial vaza por acidente —
    // um exemplo de configuracao, um runbook, um passo-a-passo de setup. Filtrar
    // por caminho um gate que procura CONTEUDO inverte o proposito dele.
    //
    // Os gates de TESTE podem ignorar prosa (markdown nao muda comportamento de
    // runtime). O de SEGREDO nao pode.
    // Casa a CHAVE YAML, nao a palavra — o comentario que EXPLICA a ausencia e
    // documentacao util, e um teste que proibisse cita-la empurraria a explicacao
    // para fora do arquivo. Mesma licao ja fixada no teste do NODE_AUTH_TOKEN.
    const sast = readFileSync(resolve(REPO_ROOT, '.github/workflows/security-sast.yml'), 'utf-8');
    expect(sast, 'scanner de segredo nao pode filtrar por caminho').not.toMatch(
      /^\s*paths-ignore\s*:/m,
    );
  });

  test('test_ledger_da_copia_vendorizada_lista_toda_divergencia', () => {
    // F-arch-2 — a copia vendorizada carrega um ledger de divergencias no
    // cabecalho, encerrado por "Todo o resto e identico ao original". Esta
    // remediacao adicionou QUATRO divergencias sem atualiza-lo.
    //
    // O ledger nao e decoracao: ele e a instrucao que a pessoa seguira quando o
    // reusable original voltar a ser acessivel. Um ledger que diz "o resto e
    // identico" faz essa pessoa descartar as quatro correcoes em silencio — e o
    // canal implantado perde assinatura, teto de tempo e ancora do cosign sem
    // que nada fique vermelho.
    const vendored = readFileSync(resolve(REPO_ROOT, '.github/workflows/build-publish.yml'), 'utf-8');
    const header = vendored.slice(0, vendored.indexOf('name: build-publish'));
    for (const item of ['timeout-minutes', 'GOMOD_TOKEN', 'cache-to', 'certificate-identity-regexp']) {
      expect(header, `divergencia nao declarada no ledger: ${item}`).toContain(item);
    }

    // A CONTAGEM declarada tem de bater com os itens enumerados. Pega o caso real
    // que o /review encontrou: a lista cresceu de 4 para 8 e duas frases do mesmo
    // cabecalho continuaram dizendo "quatro". Ledger que se contradiz nao orienta
    // ninguem.
    //
    // Limite honesto: isto NAO detecta divergencia nova — o teste nao tem acesso
    // ao original para comparar. Ele so garante coerencia interna do ledger.
    const enumerados = (header.match(/^#\s+\d+\.\s/gm) ?? []).length;
    const porExtenso: Record<string, number> = {
      quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10,
    };
    const declarados = [...header.matchAll(/divergiu em (\w+) pontos|ORIGINAL — (\w+),/gi)]
      .map((m) => porExtenso[(m[1] ?? m[2]).toLowerCase()])
      .filter((n): n is number => typeof n === 'number');
    expect(declarados.length, 'o ledger precisa declarar quantas divergencias tem').toBeGreaterThan(0);
    for (const n of declarados) {
      expect(n, `contagem declarada (${n}) nao bate com ${enumerados} itens enumerados`).toBe(
        enumerados,
      );
    }
  });

  test('test_tabela_de_publicacao_do_readme_bate_com_o_workflow', () => {
    // F-dom-infra-2 — a tabela dizia "manual dispatch | unsigned build" e citava
    // um canal Docker Hub. Ambos falsos: `sign: true` e incondicional no
    // publish.yml, e `dockerhub_image` foi removido na T4.3.
    //
    // Documentacao que descreve uma garantia de seguranca ERRADA e pior que
    // silencio: um leitor decide confiar (ou nao) num artefato pelo que a tabela
    // afirma.
    const caller = readFileSync(WORKFLOW_PATH, 'utf-8');
    const assinaSempre = /^\s*sign:\s*true\s*$/m.test(caller);
    for (const f of ['README.md', 'README.pt-BR.md']) {
      const doc = readFileSync(resolve(REPO_ROOT, f), 'utf-8');
      if (assinaSempre) {
        expect(doc, `${f}: afirma build nao assinado, mas sign: true e incondicional`).not.toMatch(
          // Cobre as variantes das duas linguas. A primeira versao casava so
          // "build nao assinado" e deu FALSO VERDE sobre "build sem assinatura"
          // no README pt-BR — a afirmacao falsa sobreviveu ao teste que existia
          // para mata-la.
          /unsigned build|build (n[aã]o assinado|sem assinatura)|sem assinatura/i,
        );
      }
      // `sign: true` e incondicional, entao TODO canal da tabela tem de declarar a
      // assinatura — nao so os que alguem lembrou de atualizar. O achado original
      // fechou so em ingles: a linha do `develop` no pt-BR ficou sem a mencao, e o
      // teste (que so proibia "unsigned") nao pegou a OMISSAO.
      if (assinaSempre) {
        const canais = doc
          .split('\n')
          .filter((l) => /^\|\s*(push|dispatch|manual|tag)/i.test(l));
        for (const canal of canais) {
          expect(canal, `${f}: canal sem declarar assinatura`).toMatch(
            /cosign|assinad/i,
          );
        }
      }
      if (!/dockerhub_image\s*:/.test(caller)) {
        expect(doc, `${f}: cita canal Docker Hub que o workflow nao publica`).not.toMatch(
          /Docker Hub `?getloopscale\//i,
        );
      }
    }
  });

  test('test_republicacao_manual_nao_dispara_a_suite_cara', () => {
    // F-arch-1 / F-xval-4 / F-wire-1 — confirmado por tres agentes do /review.
    //
    // O job `integration` (OpenAI real, ~28 min) e gateado por
    // `github.event_name == 'workflow_dispatch'`. Um workflow invocado por
    // `workflow_call` enxerga o evento do CHAMADOR — e o publish.yml declara
    // `workflow_dispatch` como escape hatch documentado de republicacao barata.
    //
    // Efeito nao intencional da T1.2: a republicacao manual passou a arrastar a
    // suite cara para dentro do gate, e a falha dela trava o escape hatch.
    // Push nao e afetado; so o dispatch.
    const integration = readFileSync(resolve(REPO_ROOT, '.github/workflows/integration.yml'), 'utf-8');

    // A flag tem de existir como input de `workflow_call` — e so ali. Um input
    // de `workflow_dispatch` seria preenchivel por quem dispara e nao serviria
    // de discriminante.
    expect(integration, 'falta o input que marca invocacao por outro workflow').toMatch(
      // Janela larga de proposito: entre `workflow_call:` e o input ha o bloco de
      // comentario que explica POR QUE a flag existe, e ele e longo. Um limite
      // apertado transformaria "documentei melhor" em teste vermelho.
      /workflow_call:[\s\S]{0,1500}called_by_workflow:/,
    );

    // O guard e multi-linha (`if: >-`), entao a busca cobre o bloco, nao a linha.
    const guard = integration.match(/^\s*if:[\s\S]{0,300}?workflow_dispatch[^\n]*/m)?.[0];
    expect(guard, 'o job caro precisa de uma guarda por evento').toBeTruthy();
    expect(guard, 'a guarda tem de negar a invocacao por workflow_call').toMatch(
      /!\s*inputs\.called_by_workflow/,
    );
  });

  test('test_job_de_build_tem_timeout', () => {
    // T3.1 — o job mais caro do repo rodava com o teto padrao de 360 min numa frota
    // cobrada por MINUTO (Blacksmith): um job pendurado e caixa, nao cota.
    //
    // O detalhe que torna isto nao-obvio: o GitHub NAO honra `timeout-minutes` em job
    // `uses:`. Aplica-lo em publish.yml — o lugar obvio — seria silenciosamente inerte.
    // O unico lugar onde funciona e dentro do proprio reusable.
    const vendored = readFileSync(resolve(REPO_ROOT, '.github/workflows/build-publish.yml'), 'utf-8');
    expect(vendored).toMatch(/timeout-minutes:\s*\d+/);
  });

  test('test_imagem_so_publica_apos_os_gates', () => {
    // T1.2 — publish.yml tinha UM `needs` (a propria guarda) e nao existe
    // `workflow_run` em nenhum workflow, entao a imagem era construida e empurrada
    // EM PARALELO ao CI. Push com teste vermelho publicava :develop, e o
    // reconciliador o puxava em <=5 min.
    //
    // ADR-5: publish.yml deixa de ignorar `.github/**`. O comentario que justificava
    // o ignore ("mudar um workflow nao muda a imagem") e falso para build-publish.yml,
    // que DEFINE como a imagem e construida. Sem essa remocao, invocar os gates daqui
    // os faria herdar o ignore e mudanca de workflow deixaria de rodar os testes que
    // validam workflows — inclusive este.
    const yaml = workflowText();

    // Ancorado na LISTA de `needs`, nao na palavra solta. A versao anterior
    // (`toMatch(/gate-contract/)`) passava com o job removido de `needs`, desde
    // que o job ainda existisse no arquivo — mutacao medida pelo /review
    // (F-tests-1). Um teste que sobrevive a remocao da coisa que ele protege
    // nao protege nada.
    expect(yaml).toMatch(/needs:\s*\[[^\]]*\bgate-ci\b[^\]]*\]/);
    expect(yaml).toMatch(/needs:\s*\[[^\]]*\bgate-contract\b[^\]]*\]/);
    expect(yaml, 'ADR-5: workflow define o build, entao mudanca dele reconstroi').not.toMatch(
      /paths-ignore:[\s\S]{0,200}'\.github\/\*\*'/,
    );
  });

  test('test_identidade_do_cosign_e_ancorada', () => {
    // T2.3 — o regexp terminava em `build-publish\\.yml@` SEM ancora terminal, entao
    // qualquer coisa depois do `@` casava. O guard existe para impedir que assinatura
    // produzida por outro workflow seja aceita; casamento aberto o enfraquece.
    const vendored = readFileSync(resolve(REPO_ROOT, '.github/workflows/build-publish.yml'), 'utf-8');
    expect(vendored, 'sem ancora terminal, qualquer ref casa').toMatch(/build-publish\\\.yml@refs\/\(heads\|tags\)\/\.\+\$/);
  });

  test('test_dockerfile_parseia_cada_from', () => {
    // Defeito real, pego so pelo run de verdade (F-xval-2): a T2.2 anotou a tag
    // original num comentario NA MESMA LINHA do `FROM`. O Docker so trata `#`
    // como comentario no INICIO da linha — no meio, ele vira argumento, e
    // `FROM img@sha AS builder   # node:22-slim` fica com 5 argumentos.
    //
    //   ERROR: dockerfile parse error on line 38: FROM requires either one or
    //   three arguments
    //
    // O teste anterior conferia que o digest ESTAVA la; nunca que o arquivo
    // PARSEIA. Digest presente num Dockerfile que nao constroi e pior que
    // nenhum: o gate fica verde e a imagem nunca sai.
    const dockerfile = readFileSync(resolve(REPO_ROOT, 'Dockerfile'), 'utf-8');
    for (const [n, line] of dockerfile.split('\n').entries()) {
      if (!/^FROM\s/.test(line)) continue;
      const args = line.trim().split(/\s+/).slice(1);
      expect(
        args.length,
        `Dockerfile:${n + 1} — FROM aceita 1 ou 3 argumentos, tem ${args.length}: ${line}`,
      ).toBeOneOf([1, 3]);
    }
  });

  test('test_bases_do_dockerfile_pinadas_por_digest', () => {
    // T2.2 — a cadeia pina as ENTRADAS (21/21 actions por SHA) e assina a SAIDA
    // (cosign no digest), mas a base sobre a qual tudo e construido flutuava numa
    // tag continuamente reconstruida (:nonroot). Era o unico elo movel.
    //
    // EC-2 — digest de INDICE, nao de plataforma. A release e multi-arch
    // (amd64+arm64); pinar o manifesto amd64 passaria verde em develop e
    // quebraria so na tag, ao resolver a base para arm64.
    const dockerfile = readFileSync(resolve(REPO_ROOT, 'Dockerfile'), 'utf-8');
    const froms = dockerfile.split('\n').filter((l) => l.startsWith('FROM'));

    expect(froms).toHaveLength(3);
    for (const line of froms) expect(line).toMatch(/@sha256:[0-9a-f]{64}/);
  });

  test('test_gates_de_seguranca_usam_digest_nao_tag', () => {
    // T2.1 — security-sast.yml rodava `semgrep/semgrep` (tag implicita :latest) e
    // `gitleaks:latest`, ambos com $PWD montado RW, enquanto actionlint.yml no MESMO
    // repo digest-pina e comenta que ":latest num gate de seguranca e a mesma classe
    // de risco". O principio estava escrito e nao aplicado justamente no arquivo que
    // roda os scanners.
    //
    // EC-2: o digest e o do INDICE (manifest list), nao o de plataforma — pinar o
    // manifesto amd64 quebraria qualquer consumidor arm64.
    const sast = readFileSync(resolve(REPO_ROOT, '.github/workflows/security-sast.yml'), 'utf-8');
    const integration = readFileSync(resolve(REPO_ROOT, '.github/workflows/integration.yml'), 'utf-8');

    expect(sast).toMatch(/@sha256:[0-9a-f]{64}/);
    expect(sast, 'tag mutavel num gate de seguranca').not.toMatch(/docker run[^\n]*:latest/);
    expect(sast, 'semgrep sem tag resolve :latest').not.toMatch(/semgrep\/semgrep\s/);
    expect(integration, 'service container tambem e dependencia').toMatch(/image:\s*\S+@sha256:[0-9a-f]{64}/);
  });

  test('a divida da copia vendorizada tem sunset, e ele ainda nao venceu', () => {
    // O cabecalho da copia sempre disse "DIVIDA CONSCIENTE, COM DATA DE VALIDADE"
    // — e ate 2026-07-28 nao trazia data nenhuma. Prosa que nao expira nao e
    // prazo, e intencao; e intencao nao segura duplicacao de pipeline.
    //
    // Este teste faz a data existir de fato. Ao vencer, ha duas saidas honestas,
    // e as duas exigem um commit: migrar (apagar a copia, voltar ao reusable) ou
    // estender a data RECONHECENDO que a divergencia ganhou mais um trimestre.
    // O que ele impede e a terceira saida, a que acontece sozinha: esquecer.
    const vendored = readFileSync(resolve(REPO_ROOT, '.github/workflows/build-publish.yml'), 'utf-8');

    const match = /SUNSET (\d{4})-(\d{2})-(\d{2})/.exec(vendored);
    expect(match, 'o cabecalho precisa declarar SUNSET YYYY-MM-DD').not.toBeNull();

    const [, y, m, d] = match as RegExpExecArray;
    const sunset = Date.UTC(Number(y), Number(m) - 1, Number(d));
    const hoje = Date.now();

    expect(
      hoje,
      `A copia vendorizada de build-publish.yml venceu em ${y}-${m}-${d}.\n` +
        'Duas saidas, ambas com commit:\n' +
        '  (a) getloopscale/loop-runtime migrou para getloopscale? Apague o arquivo, devolva\n' +
        '      publish.yml para `uses: getloopscale/loop-runtime/...` e atualize os testes\n' +
        '      desta suite no MESMO commit.\n' +
        '  (b) Ainda nao migrou? Estenda o SUNSET no cabecalho, ciente de que as\n' +
        '      quatro divergencias documentadas continuam crescendo.\n',
    ).toBeLessThan(sunset);
  });

  test('the vendored copy exists and publishes to the getloopscale namespace', () => {
    // Guarda de coerência: enquanto o `publish.yml` apontar para a cópia local, ela TEM de existir.
    const vendored = readFileSync(resolve(REPO_ROOT, '.github/workflows/build-publish.yml'), 'utf-8');
    expect(vendored).toMatch(/registry:\s*\{[^}]*default:\s*"ghcr\.io\/getloopscale"/);
    // O caller sobrescreve explicitamente — o default sozinho não é garantia suficiente.
    expect(readFileSync(WORKFLOW_PATH, 'utf-8')).toMatch(/registry:\s*ghcr\.io\/getloopscale/);
  });

  test('the vendored cosign identity is pinned to THIS repo, not to the origin repo', () => {
    // O guard de confused-deputy (EC-2) deriva a identidade keyless de repo + path do workflow.
    // Se a cópia mantivesse o regexp do original (`getloopscale/loop-runtime`), a verificação de release
    // falharia — e um regexp apontando para outro repo aceitaria assinatura de terceiro.
    const vendored = readFileSync(resolve(REPO_ROOT, '.github/workflows/build-publish.yml'), 'utf-8');
    expect(vendored).toMatch(/certificate-identity-regexp.*getloopscale\\?\/loopmem/);
    expect(vendored).not.toMatch(/certificate-identity-regexp.*getloopscale\\?\/loopscale\\?\//);
  });

  test('assina TODO artefato publicado, e atesta (SBOM/SLSA) so na release', () => {
    // O canal assinado tem de ser o canal IMPLANTADO. O reconciliador do host
    // puxa `:develop` a cada 5 min; com `sign` amarrado a tag de release, era
    // exatamente o artefato em execucao que nao tinha assinatura — a garantia
    // vivia num canal que ninguem roda.
    //
    // A separacao entre `sign` e `attest` e o que torna isso possivel: cosign
    // custa segundos, enquanto SBOM + proveniencia mode=max e o export pesado
    // (o reusable registra que o cache do GHA devolve 500/BlobNotFound nele).
    // Empacotados, a unica escolha viavel era "tudo na release".
    //
    // Este teste trava as duas pontas para que a regressao seja ruidosa: voltar
    // `sign` para release-only nao quebraria build nem push — so deixaria o que
    // roda sem assinatura, de novo, e em silencio.
    const yaml = readFileSync(WORKFLOW_PATH, 'utf-8');
    const vendored = readFileSync(resolve(REPO_ROOT, '.github/workflows/build-publish.yml'), 'utf-8');

    expect(yaml, 'sign tem de valer para todo push, nao so para tag').toMatch(/sign:\s*true/);
    expect(yaml, 'verificar junto — assinar sem verificar nao prova nada').toMatch(
      /verify:\s*true/,
    );
    expect(yaml, 'sign NAO pode voltar a ser condicional a tag').not.toMatch(
      /sign:\s*\$\{\{\s*startsWith\(github\.ref/,
    );
    expect(yaml, 'attest (export pesado) fica restrito a release').toMatch(
      /attest:\s*\$\{\{\s*startsWith\(github\.ref,\s*'refs\/tags\/v'\)/,
    );

    // E o reusable precisa mesmo tratar os dois como inputs distintos.
    expect(vendored, 'attest tem de ser input proprio').toMatch(
      /attest:\s*\{\s*required:\s*false/,
    );
    expect(vendored, 'sbom/provenance seguem attest, nao sign').toMatch(
      /sbom:\s*\$\{\{\s*inputs\.attest\s*\}\}[\s\S]{0,120}provenance:\s*\$\{\{\s*inputs\.attest/,
    );
  });

  test(':latest so sai de codigo promovido a main — tag nao e promocao', () => {
    // `:latest` e a referencia que a reconciliacao de PRODUCAO consome.
    //
    // Ela ja era condicionada a `refs/tags/v*`, mas TAG NAO E PROMOCAO: nada
    // impedia taggear um commit de develop, de um branch de trabalho ou de um
    // fork-merge e publicar :latest a partir dele. O contrato do ciclo de
    // release (develop -> main por PR, tag no merge) era DISCIPLINA, e a
    // diferenca entre disciplina e enforcement so aparece no dia em que alguem
    // taggeia no lugar errado — com producao puxando.
    //
    // Verificado contra a realidade em 2026-07-28 via a API de compare:
    //   v0.56.0 (em main)        -> behind    -> aceita
    //   origin/develop (nao promovido) -> diverged -> rejeita
    const yaml = readFileSync(WORKFLOW_PATH, 'utf-8');
    const vendored = readFileSync(resolve(REPO_ROOT, '.github/workflows/build-publish.yml'), 'utf-8');

    expect(vendored, ':latest continua restrito a tag semver').toMatch(
      /value=latest,enable=\$\{\{\s*startsWith\(github\.ref,\s*'refs\/tags\/v'\)/,
    );
    expect(yaml, 'a guarda de promocao precisa existir').toMatch(/guard-release-on-main:/);
    expect(yaml, 'a guarda so avalia tags').toMatch(
      /if:\s*\$\{\{\s*startsWith\(github\.ref,\s*'refs\/tags\/v'\)\s*\}\}/,
    );
    expect(yaml, 'compara a posicao do commit em relacao a main').toMatch(
      /compare\/main\.\.\.\$\{SHA\}/,
    );
    expect(yaml, 'so identical e behind significam promovido').toMatch(/identical\|behind\)/);
    // Sem o `needs`, a guarda existiria mas nao gatearia nada — o modo de falha
    // mais silencioso possivel: um job verde ao lado de um publish que ignorou.
    expect(yaml, 'o job da imagem precisa DEPENDER da guarda').toMatch(
      /needs:[\s\[]*guard-release-on-main/,   // lista desde T1.2: [guard, gate-ci, gate-contract]
    );
  });

  test('arm64 e construido na release e NAO em todo push de develop (custo de emulacao)', () => {
    // Duas assercoes com intencoes opostas, de proposito.
    //
    // (1) A capacidade tem de existir: uma imagem so-amd64 nao roda em no
    //     Graviton, e o erro no cluster e obscuro. O delta medido entre a
    //     familia AMD e o Graviton foi ~$100/mes numa maquina de 8 vCPU/32 GB.
    //
    // (2) Ela NAO pode estar ligada em develop: arm64 aqui sai por emulacao
    //     (QEMU) sobre um build que ja leva ~14 min a frio pelo double-build do
    //     gate Trivy. Ligar em todo push cobraria esse preco por iteracao, sem
    //     consumidor ARM hoje. Este teste e o que impede a mudanca silenciosa —
    //     ela nao quebraria nada, so tornaria cada push mais lento, e ninguem
    //     ligaria uma coisa a outra semanas depois.
    const caller = readFileSync(WORKFLOW_PATH, 'utf-8');
    const vendored = readFileSync(resolve(REPO_ROOT, '.github/workflows/build-publish.yml'), 'utf-8');

    expect(vendored, 'o reusable precisa aceitar platforms como input').toMatch(
      /platforms:\s*\{\s*required:\s*false/,
    );
    expect(vendored, 'o default tem de ser amd64 — custo zero para quem nao opta').toMatch(
      /platforms:[\s\S]{0,80}default:\s*"linux\/amd64"/,
    );
    expect(vendored, 'o build precisa repassar o input ao build-push-action').toMatch(
      /platforms:\s*\$\{\{\s*inputs\.platforms\s*\}\}/,
    );
    expect(vendored, 'QEMU e necessario para cross-arch e deve ser condicional').toMatch(
      /setup-qemu-action@[0-9a-f]{40}/,
    );

    // O chamador liga arm64 SOMENTE em tag de release.
    expect(caller, 'arm64 so na release').toMatch(
      /platforms:\s*\$\{\{\s*startsWith\(github\.ref,\s*'refs\/tags\/v'\)\s*&&\s*'linux\/amd64,linux\/arm64'\s*\|\|\s*'linux\/amd64'/,
    );
  });

  test('o reusable EXPORTA o digest — sem isso o deploy nao tem como ser idempotente', () => {
    // O digest e o unico identificador imutavel do que foi publicado. Ele ja era
    // calculado e usado para assinar, mas morria no fim do job: `workflow_call`
    // nao declarava `outputs`, entao nenhum consumidor o recebia e o deploy tinha
    // de resolver a TAG no momento do pull. Tag se move — duas aplicacoes "da
    // mesma versao" podem trazer imagens diferentes, e a idempotencia morre ai.
    //
    // Este teste existe porque a perda e SILENCIOSA: remover o bloco `outputs`
    // nao quebra build, push, assinatura nem verificacao. So quebra quem consome.
    const vendored = readFileSync(resolve(REPO_ROOT, '.github/workflows/build-publish.yml'), 'utf-8');

    // Nivel workflow_call — o que o chamador enxerga.
    expect(vendored, 'workflow_call precisa declarar o output digest').toMatch(
      /outputs:[\s\S]*?digest:[\s\S]*?value:\s*\$\{\{\s*jobs\.build-publish\.outputs\.digest/,
    );
    expect(vendored, 'workflow_call precisa declarar o output image_ref').toMatch(
      /image_ref:[\s\S]*?value:\s*\$\{\{\s*jobs\.build-publish\.outputs\.image_ref/,
    );

    // Nivel job — a ponte ate o step que realmente produz o digest.
    expect(vendored, 'o job precisa mapear digest a partir do step de build').toMatch(
      /digest:\s*\$\{\{\s*steps\.build\.outputs\.digest\s*\}\}/,
    );
    expect(vendored, 'image_ref precisa ser fixado por @digest, nunca por tag').toMatch(
      /image_ref:\s*\$\{\{\s*inputs\.registry\s*\}\}\/\$\{\{\s*inputs\.image\s*\}\}@\$\{\{\s*steps\.build\.outputs\.digest/,
    );
  });

  test('.trivyignore exists; every non-comment line is a CVE id (EC-43)', () => {
    const text = readFileSync(TRIVYIGNORE_PATH, 'utf-8');
    const entries = text
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.length > 0 && !l.startsWith('#'));
    for (const entry of entries) {
      expect(entry).toMatch(/^CVE-\d{4}-\d+/);
    }
  });
});
