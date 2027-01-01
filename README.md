# airplane

Simulador de voo para o navegador, feito para o celular na horizontal. Sem servidor: é um site estático.

**Aviões:** Cessna 172, Embraer A-29 Super Tucano, Embraer E195-E2, Saab Gripen E, Lockheed Martin F-22A.
**Cenários:** Rio de Janeiro, Fernando de Noronha, Lençóis Maranhenses, Alpes (Matterhorn), Himalaia (Lukla e Everest), Lofoten, Santorini, Grand Canyon. Todos com imagem de satélite e relevo reais; no Rio, também 330 mil prédios reais.

## Escola de voo

Cinco aulas no Cessna 172, em Fernando de Noronha: decolar, curvas, voo lento e estol, pouso, circuito completo. O instrutor (`src/lessons.ts`) só lê os instrumentos e diz o que corrigir; não muda a física nem os comandos. Em `test/lessons.test.ts`, um aluno simulado segue as instruções e precisa concluir todas.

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

## Estrutura

- `src/sim/`: física (6 graus de liberdade, 200 Hz) e dados de cada avião em `specs.ts`.
- `src/world/`: relevo, céu, água, prédios, aeroportos.
- `src/aircraft/`: modelos 3D gerados por código.
- `src/ui/`, `src/game.ts`, `src/main.ts`: comandos, painel, câmeras e menu.
- `tools/bake/`: scripts Python que geram `public/scenes/` a partir dos dados abertos. Só são necessários para criar ou refazer cenários.

Para testar direto, sem menu: `/?fly&aircraft=a29&scene=rio&start=final&time=tarde`.

## Limites conhecidos

- A imagem de satélite tem 10 m por pixel: boa acima de uns 300 m, borrada rente ao chão.
- Coeficientes aerodinâmicos são estimados e calibrados pelo desempenho publicado. Serve para jogar, não para treinar.
- Não há consumo de combustível, noite nem painel de instrumentos 3D.

## Dados e licenças

- Imagens: contém dados modificados do Copernicus Sentinel.
- Relevo: Copernicus DEM GLO-30, © DLR e.V. 2010–2014 e © Airbus Defence and Space GmbH 2014–2018, fornecido pela União Europeia e pela ESA.
- Prédios (`public/scenes/rio/buildings.bin`): Overture Maps Foundation, © colaboradores do OpenStreetMap, licença ODbL.
- Pistas: OurAirports (domínio público); a de Barreirinhas foi medida na imagem de satélite.
- O [JSBSim](https://github.com/JSBSim-Team/jsbsim) e os [modelos da UIUC](https://m-selig.ae.illinois.edu/apasim/Aircraft-uiuc.html) foram consultados como referência para conferir ordens de grandeza; nenhum arquivo deles está aqui (ambos têm partes GPL).
