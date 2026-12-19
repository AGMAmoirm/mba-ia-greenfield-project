# StreamTube no Codex

Leia [CLAUDE.md](CLAUDE.md) como instruções comuns do repositório e siga as regras aplicáveis em .claude/rules. Dev e main têm papéis distintos. Crie feature/* a partir de dev, integre por dev e preserve main para integração estável.

## Execução manual equivalente

Abra .claude/skills/<etapa>/SKILL.md antes de cada etapa. Use as instruções e os modelos originais. Quando uma etapa pedir um leitor, use o contrato homônimo em .claude/agents/ e faça uma leitura separada, limitada aos arquivos desse contrato. Registre conflitos e evidência antes da síntese. O fluxo manual dispensa a instalação do Claude Code.

1. research consolida alternativas, fontes e recomendações em docs/decisions. Registre as escolhas confirmadas.
2. plan-context consolida escopo, decisões e dependências em context.md.
3. plan-validate grava validation.md. plan-resolve fecha pendências e consulta o MCP Context7 para registrar APIs e versões em library-refs.md. Repita a validação até clean.
4. plan-build produz plano com SIs, contratos, dependências e entregáveis.
5. implement executa um SI por vez. Atualize progress.md após testes reais. Bloqueie avanço quando falhar. Ao encerrar, execute testes unitários, integração, e2e, tsc e lint.

O desafio da Fase 03 usa docs/decisions/technical-decisions-phase-03-videos.md e docs/phases/phase-03-videos/. O frontend está fora do escopo. Execute Codex na raiz confiável do projeto para carregar .codex/config.toml. O MCP PostgreSQL usa a rede local do Compose mba-04-04-streamtube. Nunca armazene credenciais reais no arquivo de projeto.
