# LOS PIBBLES Arena · Trios ranqueados

O site publica as contagens agregadas da última temporada disponibilizada em [EliF77/brawlstars-ranked](https://huggingface.co/datasets/EliF77/brawlstars-ranked). [Licença da compilação](NOTICE.txt). Projeto de fãs sem endosso da Supercell. [Política de conteúdo de fãs](https://supercell.com/en/fan-content-policy/).

## Leitura

Consulte [o índice](https://brunogggggl-dot.github.io/arena-trios/manifest.json) e use o campo file do recorte escolhido. Em cada linha de trios, os três números são o identificador da composição, o total de vitórias e o total de séries decididas. Para formar o identificador, ordene os três índices de base zero em roster e calcule `a * 65536 + b * 256 + c`. A ordem das escolhas não importa.

## Critérios

- Recalculamos a temporada inteira a partir de uma revisão fixa com o controle de duplicatas da fonte aprovado. Nunca somamos duas exportações.
- Exigimos seis personagens distintos, todos na mesma liga, mapa e modo. Para Bronze a Diamante aceitamos apenas uma vitória simples. A partir do Mítico, vence o primeiro a duas vitórias. Empates intermediários não contam como vitórias. Descartamos séries inconclusivas e resultados posteriores à decisão.
- Um confronto decidido gera uma vitória e uma derrota. O índice lista também as ligas sem trios suficientes. Só divulgamos contagens de trios com 30 ou mais séries. As ligas mais altas estão sobrerrepresentadas. Os dados não revelam a ordem do draft nem os vetos.
- O leitor seleciona apenas as colunas necessárias. Não exportamos informações de jogadores.

## Operação

Node com Zstandard nativo, sem módulos adicionais. Em um diretório de trabalho novo, execute `node --test tests.cjs` e `node ranked.cjs`. Somente a pasta site é publicada. A tarefa roda a cada alteração da main, manualmente ou diariamente às 09h37 UTC, sujeita a atrasos e à atualização da fonte. Se os dados forem incompatíveis ou a leitura falhar, o Pages mantém a última versão implantada. Verifique o agendamento após 60 dias sem atividade no repositório.
