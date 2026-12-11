# Testar Barramento — V.tal

Site estático (`index.html`) publicado na Vercel a cada push na `main`. Banco de dados: Supabase.

## Banco de dados (uma vez)
1. Supabase → SQL Editor → New query → cole `supabase/schema.sql` → Run.
2. Supabase → Project Settings → API → copie a **Project URL** e a chave **anon / publishable** (nunca a `service_role`).
3. No `index.html`, já preenchido com o projeto `edrnecnhjmbictlacoav` (mesmo do Painel de Indicadores).

## Funções
- **Registrar teste:** ao final de cada teste o app pergunta se deseja registrar. Fica salvo com data/hora, visível para todos no histórico do trecho e no botão HISTÓRICO, com comparação "melhor / pior" contra o registro anterior.
- **Novos barramentos (ADICIONAR):** a planilha enviada é gravada no banco e aparece para todos os usuários.
- Acesso aberto, sem login. O histórico de testes não pode ser editado nem apagado pelo app.

## Curvas anexadas aos testes
Na base histórica cada teste registrado tem o botão **Anexar curva** (aceita vários arquivos, até 25 MB cada). Testes com arquivo ganham a flag **CURVAS** e o botão **Baixar**. Requer rodar o bloco 4 do `supabase/schema.sql` (tabela `tb_curvas` + bucket `curvas`).

## Analisador de curvas (.SOR)
Módulo `src/sor-analisador.js` (embutido no `index.html` entre `/*TBSOR-BEGIN*/` e `/*TBSOR-END*/`). Lê SOR Telcordia SR-4731 v1 e v2 no navegador, sem enviar nada a servidor.
- **Compilado:** anexe um `.zip` (vários arquivos) ou 2 `.sor` (LR/RL) ao teste registrado.
- **Extrair:** `📦 Extrair` lista o conteúdo do ZIP (baixar cada arquivo / analisar); `⬇ Baixar tudo (.zip)` junta todos os anexos.
- **Analisar:** `📈 Analisar curvas` abre curva com zoom/cursores A-B, tabela de eventos, análise automática por regras (limites no topo do arquivo, `LIM`), média bidirecional LR/RL e comparação com testes anteriores do mesmo trecho.
- Para regenerar o `index.html` após editar o módulo, substitua o trecho entre os marcadores.

## Melhorias realizadas e ADMIN
- Ao registrar um teste, além do BA/JM há o campo opcional **Melhorias realizadas** (texto livre), exibido no histórico e pesquisável.
- **ADMIN** (botão 🔐 ADMIN no topo): login pelo Supabase Auth. Admin pode excluir testes (com seus arquivos) e arquivos de curvas. Incluir testes/arquivos continua aberto a todos.
- Configuração: rodar o bloco 5 do `supabase/schema.sql` e criar os usuários em *Authentication > Users* (e-mail/senha, *Auto Confirm*). A lista de admins fica na tabela `tb_admins`. Senhas nunca vão para o código.

## Relatório de curvas (1 ou várias)

No analisador (avulso ou dentro de um teste) o card **Relatório de curvas — padrão TESTAR BARRAMENTO** exporta o mesmo modelo 16:9 (PDF compartilhável, PowerPoint, PDF, PNG) para **uma curva** (página inteira) ou **todas as curvas carregadas** (de duas em duas, lado a lado). O comparativo continua com seus botões próprios.

## Visão anterior (antes × depois da atividade)

No preenchimento do teste, o card **Informar visão anterior** abre os mesmos campos (Pout TX / Pin RX por equipamento) e a **data de referência** da medição anterior. As medidas preenchidas acima passam a ser o DEPOIS. O resultado traz o comparativo por equipamento, a variação e a conclusão de melhoria (pior caso antes → depois), e tudo é salvo em `dados.comp`, aparece no histórico e vai no compartilhamento (imagem, PowerPoint e texto).

## Admin: corrigir trechos e testes

Com o login ADMIN: **✏ Editar trecho** (distância, descrição, referência, equipamentos A/B, estações, inverter TX↔RX, incluir/excluir linhas) e **✏ Editar** em cada teste registrado (protocolo, melhorias e data de referência). Rode o bloco 6 do `supabase/schema.sql` para liberar a exclusão de linhas de trechos.

## Identidade visual V.tal
Logos oficiais embutidos (`window.TBLOGO`, base64: versões positiva/negativa e símbolo), favicon do símbolo, paleta do guia de marca (amarelo #FFD919, cinzas #2E2D39/#514F66, amarelo escuro #694A00 para texto sobre branco) em ambos os temas, relatório/PPT/imagem de compartilhamento com a marca. Ao corrigir os sentidos de um trecho como admin, os testes já registrados daquele trecho têm os nomes dos sentidos atualizados.

## Topo clean e celular (padrão do Painel de Indicadores / statuscof)
- Topo no mesmo estilo do statuscof: logo oficial V▪tal (Preferencial positivo/negativo), título discreto, faixa em gradiente amarelo→cinza, ações compactas com ícones e alternador de tema ☀/☾. No celular as ações viram uma barra de ícones abaixo do título.
- Campos numéricos usam teclado decimal (`inputMode="decimal"`), aceitam vírgula (vira ponto) e, em telas de toque, mostram o botão **±** para trocar o sinal (teclados de celular que não têm "-").
- `color-scheme` declarado e `text-size-adjust` travado para evitar distorção no Samsung Internet/modo escuro forçado.

## Exportar testes do histórico
Cada teste registrado (histórico do trecho e botão Histórico) tem **⇪ Exportar**: Compartilhar, Imagem 16:9 (PNG), PowerPoint (.pptx) e Copiar texto. O resumo segue o padrão "Resumo dos 2 sentidos" (Fibra 1/LR verde, Fibra 2/RL azul, medições por equipamento, conclusão, antes × depois, melhorias, Raman e atenuador), desenhado a partir de `tb_testes.dados`. Módulo `src/historico-export.js`, embutido no `index.html` entre `/*TBHX-BEGIN*/` e `/*TBHX-END*/`.
O botão "Análise com Inteligência Artificial" foi removido.

## Analisador: comparar várias curvas
Com 2 ou mais curvas carregadas (.sor soltos ou .zip), o cartão **Comparar curvas** lista todas com caixa de marcar (Marcar todas, Desmarcar todas, Só 1550 nm / Só 1625 nm). As marcadas aparecem sobrepostas no gráfico, cada uma com uma cor, e numa tabela comparativa (λ, comprimento, perda total, Δ perda × curva aberta, atenuação, eventos, pior evento, análise). Com só uma marcada, vale a comparação lado a lado de eventos. O relatório 16:9 tem a opção **Curvas selecionadas**, além de "Somente esta curva" e "Todas".

## ADMIN: Base de cadastro
Aba **Base cadastro** no topo (só ADMIN), módulo `src/base-cadastro.js` (embutido entre `/*TBBASE-BEGIN*/` e `/*TBBASE-END*/`):
- **Barramentos e trechos:** busca, lista por barramento (origem banco / lista interna), ✏ Editar trecho, 🗑 Excluir trecho, 🗑 Excluir barramento.
- **Possíveis duplicidades:** pares com nome quase igual (1 caractere trocado, faltando ou sobrando) e equipamentos em comum; números vizinhos (0341/0342) ficam de fora. Botão "Excluir este (correto: …)".
- **Excluídos:** registro de cada exclusão (motivo, justificativa, quem e quando) com ↺ Restaurar.
Toda exclusão pede **motivo** (duplicidade por erro de digitação, desativado, cadastro incorreto, outro) e **justificativa** (mín. 10 caracteres); em duplicidade, informa o barramento correto.
Como fica gravado: uma linha marcadora por trecho em `tb_trechos` com `sentido='EXCLUIDO'`, `ponta_a='BARRAMENTO'|'TRECHO'`, `ponta_b`=lote, `estacao_b`=motivo e `estacao_a`=JSON com justificativa, autor, data e as linhas apagadas (é o que permite restaurar). As linhas reais do trecho são apagadas (regra do bloco 6 do `schema.sql`). O marcador também oculta trechos da lista interna. Testes registrados continuam no Histórico. O botão 🗑 Excluir trecho na tela do trecho abre o mesmo pedido de justificativa.

## Analisador: manual de ajuste do OTDR
No Analisador de curvas avulso (botão 📈 no topo) o cartão **📘 Manual · Guia de ajuste do OTDR (fibra para barramento DWDM)** fica sempre visível, com a imagem `guia-otdr-barramento-dwdm.png` (pulso, alcance e média por extensão do enlace): logo abaixo da área de anexar arquivos e, com curvas carregadas, no fim da página. Tocar na imagem abre em tamanho real. Para trocar o guia, substitua o arquivo PNG mantendo o nome.
