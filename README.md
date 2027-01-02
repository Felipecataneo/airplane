# airplane

Simulador de voo para o navegador, feito para o celular na horizontal. Sem servidor: é um site estático.

**Aviões:** Cessna 172, Embraer A-29 Super Tucano, Embraer E195-E2, Saab Gripen E, Lockheed Martin F-22A.
**Cenários:** Rio de Janeiro, Fernando de Noronha, Lençóis Maranhenses, Alpes (Matterhorn), Himalaia (Lukla e Everest), Lofoten, Santorini, Grand Canyon. Todos com imagem de satélite e relevo reais; e 455 mil prédios reais, 330 mil deles no Rio.

## Escola de voo

Cinco aulas no Cessna 172, em Fernando de Noronha: decolar, curvas, voo lento e estol, pouso, circuito completo. O instrutor (`src/lessons.ts`) só lê os instrumentos e diz o que corrigir; não muda a física nem os comandos. Em `test/lessons.test.ts`, um aluno simulado segue as instruções e precisa concluir todas.

## Missões

Seis voos curtos com nota de 0 a 1.000 (`src/missions.ts`): vento em Santos Dumont, ponte aérea com o E195, pane de motor em Noronha, Lukla, temporal em Leknes e rasante no Grand Canyon. O recorde fica no aparelho. **Desafiar alguém** gera um link como `/?m=lukla&p=812`: missão e pontos vão no próprio endereço, sem servidor, então qualquer um pode editá-lo. É provocação entre amigos, não placar. Em `test/missions.test.ts`, um piloto simulado voa todas no relevo real e precisa passar de 700 pontos.

## Tráfego aéreo

Cada cenário tem de 3 a 5 aviões em rota (`traffic` em `src/world/scenes.ts`): circuitos baixos que acompanham o relevo e aerovias com trilha de condensação. Um losango mostra tipo, distância e diferença de altitude em centenas de pés; o aviso TRÁFEGO acende uns 25 s antes de uma passagem perigosa. Dá para colidir. Eles não pousam nem desviam de você. Nas aulas, o céu fica vazio.

## Aplicativo e uso sem internet

O build gera `dist/sw.js` a partir de `src/sw.js` (ver `tools/pwa.ts`). O app inteiro é guardado na primeira visita; cada cenário, no primeiro voo ou pelo menu **Instalar e usar sem internet**. Arquivos têm hash: refazer um cenário faz o aparelho baixar só o que mudou. O service worker não roda em `npm run dev`; teste com `npm run build && npm run preview`.

## Rodar

```bash
npm install
npm run dev      # abre também na rede local, para testar no celular
npm test         # física comparada com desempenho publicado
npm run build    # gera dist/
```

O modo "inclinar o celular" exige HTTPS (funciona na Vercel, não em `http://192.168...`).

## Publicar na Vercel

1. Em vercel.com: **Add New → Project** e importe este repositório.
2. Não mude nada: `vercel.json` já define Vite. Não há variáveis de ambiente.
3. A Vercel publica a branch `main` como produção; as outras branches ganham um endereço de prévia.

## Comandos no computador

| Tecla | Função |
|---|---|
| Setas ou WASD | manche (seta para baixo sobe o nariz) |
| Shift / Ctrl (ou + / −) | potência |
| Q / E | leme |
| B ou espaço | freio |
| F / V | flape |
| G / C | trem / câmera |
| P / R | pausa / recomeçar |
| Page Up / Page Down | compensador (pilotagem realista) |

**No chão**, o manche ou o celular inclinado também vira a roda do nariz. Na pilotagem realista com o manche da tela, use o leme. O centro da inclinação é a posição do celular ao começar; pausar e voltar refaz.

**Controle (gamepad):** direcional esquerdo no manche, direito para olhar, LT/RT na potência, LB/RB no leme, A no freio, B no trem, X/Y no flape, direcional digital no compensador, View na câmera e Menu na pausa.

## Medir desempenho

Abra com `?debug` no endereço: aparece um medidor de quadros por segundo, e **Copiar** gera um relatório com aparelho, resolução, tempos e os cinco piores quadros (`s` = segundo do voo, `ms` = duração). O jogo baixa a qualidade sozinho quando o quadro passa de 22 ms.

## Estrutura

- `src/sim/`: física (6 graus de liberdade, 200 Hz) e dados de cada avião em `specs.ts`.
- `src/world/`: relevo, céu, água, prédios, aeroportos.
- `src/aircraft/`: modelos 3D gerados por código.
- `src/ui/`, `src/game.ts`, `src/main.ts`: comandos, painel, câmeras e menu.
- `src/world/foliage.ts`, `trees.ts`: árvores pintadas por código ao carregar e plantadas onde a foto é verde.
- `src/start.ts`: posição inicial e vento, usados pelo jogo e pelos testes.
- `tools/bake/`: scripts Python que geram `public/scenes/` a partir dos dados abertos. Só são necessários para criar ou refazer cenários.

Para testar direto, sem menu: `/?fly&aircraft=a29&scene=rio&start=final&time=noite&cam=cabine` ou `/?fly&m=pane`.

O código TypeScript é formatado com Prettier (`npm run format`); o CI confere.

## Limites conhecidos

- A imagem de satélite tem 10 m por pixel: boa acima de uns 300 m. Mais baixo, a textura do solo é gerada por código; pátios, pistas de táxi e ruas são reais só em volta dos aeroportos.
- Posição e tamanho dos prédios são reais; a altura só é medida em parte do Rio, dos Alpes e do Grand Canyon, e nos outros é estimada. Cor e telhado seguem o costume do lugar, não cada casa.
- À noite, as luzes das ruas vêm da malha viária, não de medição.
- Painel 3D só no Cessna; nos demais, a cabine mostra o HUD.
- Árvores não são reais uma a uma: o lugar vem do verde da foto, e a espécie, do cenário.
- Coeficientes aerodinâmicos são estimados e calibrados pelo desempenho publicado. Serve para jogar, não para treinar.
- Não há consumo de combustível nem controle de tráfego aéreo.
- O desempenho em celulares reais ainda não foi medido de forma sistemática.

## Dados e licenças

- Imagens: contém dados modificados do Copernicus Sentinel.
- Relevo: Copernicus DEM GLO-30, © DLR e.V. 2010–2014 e © Airbus Defence and Space GmbH 2014–2018, fornecido pela União Europeia e pela ESA.
- Prédios (`buildings.bin`), pátios, táxis e ruas (`ground.webp`, `ground.json`) e luzes (`lights.webp`): Overture Maps Foundation, © colaboradores do OpenStreetMap, licença ODbL.
- Pistas: OurAirports (domínio público); a de Barreirinhas foi medida na imagem de satélite.
- O [JSBSim](https://github.com/JSBSim-Team/jsbsim) e os [modelos da UIUC](https://m-selig.ae.illinois.edu/apasim/Aircraft-uiuc.html) foram consultados como referência para conferir ordens de grandeza; nenhum arquivo deles está aqui (ambos têm partes GPL).
