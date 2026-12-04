# Smart Document Import — proposta técnica (para aprovação)

Status: **decidido em 03/12/2026 — IA via MCP (ADR-094).** O RevOps não recebe nem processa o documento: a IA do usuário (Claude/ChatGPT, na conta dele) lê o PDF/imagem e manda os itens estruturados pelas ferramentas `preparar_itens_contrato` e `preparar_notas_empenho`; o RevOps abre a conferência e só grava depois da confirmação. Documentação no módulo **API e IA** (`/integracao-ia`). As seções abaixo ficam como registro da proposta original (motor próprio com OCR/IA), que não será construído agora.
Data: 03/12/2026.

## 1. O que o RevOps já tem e dá para reaproveitar

| Peça | Onde | Uso no Smart Import |
|---|---|---|
| Leitura de PDF com texto (pdf.js) no navegador | `apps/web/src/features/playbooks/pdfImport.ts` | Extração nativa (camada 1), sem custo e sem enviar o documento para fora |
| Leitura de planilha (.xlsx/.csv) | `read-excel-file`, `services/xlsx.ts` | Mesmo pós-processamento de colunas |
| Colar do Excel e importar planilha de itens | `ContractProducts.tsx` (ADR-093) | O passo "Conferência" já existe: tabela editável, duplicados desmarcados, totais |
| Conferência da relação de NE | `NeRelationImport.tsx` (ADR-086/087) | Padrão de 4 etapas, edição de qtd/preço/saldo, validação, tudo ou nada |
| Documentos do contrato (base64 no banco, por tenant, com setor) | `contract_documents`, `routes/contractWork.ts` | Guardar o original como evidência vinculada |
| Desfazer importação | `bulk-delete` de NE (ADR-087), exclusão de itens por conjunto (ADR-089) | Reverter com checagem de dependências |
| Histórico e auditoria | `contract_events`, `audit()` | Registro de cada importação |
| Fila idempotente + rotina | `automationQueue`, crons da Vercel | Processamento assíncrono de documentos longos |

**O que não existe:** nenhum provedor de IA/OCR integrado no backend (o MCP é o caminho inverso: IAs acessando o RevOps). Não há armazenamento de objetos (S3/Blob): documentos ficam no Postgres. Funções na Vercel têm **30 s** e corpo de até ~4,5 MB.

## 2. Arquitetura proposta

```
[Tela de destino] → botão "Importar documento" (schema do módulo)
      │
      ▼
 POST /api/doc-import            → cria import_job (tenant, módulo, schema, arquivo)  ── responde já (202)
      │
      ▼
 Motor (provedores em cadeia, cada um pode ser desligado por tenant):
   1. Nativo    — PDF com texto: pdf.js extrai texto + posição (x, y, página) → reconstrução de tabela por colunas
   2. OCR       — PDF digitalizado/imagem: OCR com coordenadas (Tesseract no servidor ou serviço autorizado)
   3. Tabelas   — junta linhas quebradas, cabeçalho repetido por página, células mescladas, lotes
   4. IA multimodal (opcional, por autorização do tenant) — só quando 1–3 deixam baixa confiança;
      recebe a página + o schema; o conteúdo do documento é tratado como DADO, nunca como instrução
   5. Validação — schema do módulo (tipos, obrigatórios, qtd × unitário = total, duplicidades, somatórios)
      │
      ▼
 import_job.result = { itens[], campos com confiança, página/posição de origem }
      │
      ▼
[Conferência] documento à esquerda (pdf.js renderiza a página e destaca a origem) · itens à direita (tabela editável)
      │
      ▼
 POST /api/doc-import/:id/commit → grava no destino (rota do módulo, tudo ou nada) + vincula o original + histórico
 POST /api/doc-import/:id/revert → desfaz se não houver dependências (medição, reserva, NE consumida)
```

- **Schemas por contexto** (`packages/domain/src/importSchemas.ts`): campos, tipos, sinônimos de cabeçalho, regras e a função de gravação. Primeiros: itens do contrato, relação de NE, itens de ARP, itens de edital/TR.
- **Provedores intercambiáveis** (`services/docImport/providers/*.ts`) com a mesma interface `extract(page) → blocos/tabelas com coordenadas e confiança`. Trocar de fornecedor = trocar o provedor, sem tocar nos módulos.
- **Assíncrono:** o job roda em etapas curtas (por página) para caber nos 30 s; a tela acompanha o progresso. Documento grande continua na rotina (cron) e avisa quando ficar pronto.
- **MyMind:** o resultado (documento + itens) pode ser publicado para o MyMind por evento de domínio, só para quem autorizou. Ainda não existe integração com o MyMind no código: precisa da especificação dele.

## 3. Segurança

- Processamento no backend; chaves só no servidor (variáveis de ambiente por tenant).
- Validação de tipo real (assinatura do arquivo, não só a extensão), tamanho (proposta: 20 MB, 200 páginas) e páginas protegidas por senha.
- Isolamento por tenant em `import_jobs`; acesso pelo módulo de destino; retenção configurável do arquivo temporário (proposta: 30 dias; o original confirmado fica como documento do contrato).
- IA externa **desligada por padrão**; ligar exige autorização do administrador do tenant e fica registrado. Sem autorização, o motor usa só extração nativa + OCR local.
- Instruções no documento são ignoradas: o prompt do provedor separa schema (instrução) de conteúdo (dado) e a saída é validada pelo schema.

## 4. Dependências

| Item | Para quê | Observação |
|---|---|---|
| pdf.js (já existe no web) | extração nativa e visualização | adicionar no servidor (`pdfjs-dist` legacy build) |
| OCR | digitalizados e imagens | Tesseract (WASM, sem custo, mais lento) ou serviço gerenciado (custo por página) |
| Provedor de IA multimodal | tabelas difíceis, baixa confiança | a escolher; integração por interface, sem acoplar |
| Armazenamento de objetos | arquivos grandes fora do Postgres | recomendável (Vercel Blob ou S3) antes de aceitar PDFs grandes |
| TIFF | conversão para PNG | biblioteca de imagem no servidor |

## 5. Custos estimados por documento

- **PDF com texto (maioria dos editais, ARPs e NEs geradas por sistema):** custo de infraestrutura apenas (centavos).
- **Digitalizado com OCR local:** sem custo de terceiros; tempo maior (estimativa: segundos por página).
- **IA multimodal:** depende do provedor e do modelo escolhidos; o custo cresce com o número de páginas enviadas. O motor só envia as páginas com baixa confiança, não o documento inteiro. Antes de ligar, faremos uma medição com 10 documentos reais para dar o custo médio por documento com o provedor escolhido.

## 6. Riscos

- Tabelas com células mescladas e quebra entre páginas: principal fonte de erro → conferência obrigatória antes de gravar, origem de cada linha visível.
- Digitalizações ruins: OCR com baixa confiança → sinalizar, nunca inventar valor.
- Limite de 30 s e de corpo na Vercel → processamento por página em fila e upload direto para armazenamento de objetos.
- Dados sensíveis em provedor externo → desligado por padrão, autorização do admin.
- Custo de IA sem controle → teto mensal por tenant e uso só em baixa confiança.

## 7. Plano incremental (branch `feat/smart-document-import`, migrations não destrutivas)

1. **Base**: `import_jobs` (migração), schemas por contexto, tela de 4 etapas reaproveitando a conferência atual; entrada por planilha e colar (já pronto) passa a usar o mesmo fluxo.
2. **PDF nativo**: extração com coordenadas, reconstrução de tabela, visualização com destaque da origem. Testes com editais, ARPs e NEs reais (bons e ruins).
3. **OCR**: digitalizados e imagens (PNG/JPG/TIFF), confiança por campo.
4. **IA opcional**: provedor escolhido, autorização por tenant, teto de custo, medição de custo real.
5. **Rollout por módulo**: Contratos (itens e NE) → ARP → Licitações/Edital → Pré-vendas/Viabilidade → Produto; MyMind quando houver a especificação.

## 8. Decisões pendentes

1. Provedor de IA (ou só nativo + OCR na primeira entrega).
2. Autorização para enviar documentos a provedor externo (quem libera e para quais módulos).
3. Armazenamento de objetos (Vercel Blob/S3) para PDFs grandes.
4. Especificação/API do MyMind.
5. 10 documentos reais (bons e ruins) para os testes.
