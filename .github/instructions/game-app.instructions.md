---
applyTo: 'application/frontend/game-app/**'
---
# Project Context

This is an Angular TypeScript project with the following characteristics:

## Technology Stack

- Angular 22
- TypeScript
- RxJS
- Angular Material
- Tailwind CSS v4

## Code Conventions

- Zoneless, so use `signal` for all reactive variables used in templates
- Type `signal` / `computed` generics as readonly: `ReadonlyArray<Readonly<T>>` for arrays, `ReadonlyMap<K, Readonly<V>>` for maps (`Readonly<>` is omitted for primitives, e.g. `ReadonlyArray<string>`)
- Inject dependencies using `inject()` function
- Use `takeUntilDestroyed()` for subscription cleanup
- Input/Output uses `input()`, `model()` and `output()` signal function with `readonly` modifier
- Use `viewChild()`, `contentChild()`, `viewChildren()`, `contentChildren()` signal functions
- The template of a component lives in its own `.html` file (`templateUrl`), never inline in the `.ts`
- Follow Angular style guide naming conventions
- Use protected/private access modifiers appropriately
- Strict typing everywhere
- Never use a deprecated API (signature, option, function), in the code as in the specs: use the
  replacement its `@deprecated` note gives. `npm run lint` reports them in the code
  (`sonarjs/deprecation`) but not in the specs, which get the test rules only: check those yourself
- The app is in development, not in production: do not add backward compatibility or rollout
  handling (protocol versioning, support for clients on an older bundle, data migration). Breaking
  the peer-to-peer message format is fine, all the peers run the same build

## Styling

- Prefer Tailwind utilities in the templates to component stylesheets. Keep a stylesheet for what
  utilities cannot express simply (e.g. styles of Material or CDK internals)
- Never hard-code a color: use the `--app-*` variables of `src/styles.scss`, exposed as Tailwind colors
  in `src/tailwind.css` (`bg-app-surface`, `text-app-accent-text`...), or the `--mat-sys-*` variables of
  Material. A new color gets a variable, a `light-dark()` pair when the dark theme needs another one (or
  a system variable of Material), then its `--color-app-*` entry in `@theme inline`
- Elements that look alike share a `@utility` of `src/tailwind.css` (e.g. `rule-card`, `toc-chip`),
  rather than repeating the same list of classes
- Write the markup plainly: no `*:` child variants nor `[&_...]` arbitrary variants to style children
  from their parent, and no `@for` over a literal list only to avoid repeating elements
- Material's typography sits in the `base` layer of Tailwind (`styles.scss`): out of any layer,
  `.mat-typography h3` would win over the utilities of the elements, whatever their specificity. It
  follows the Material 3 scale, where `h1` to `h6` are display and headline sizes: a heading without a
  size of its own takes a class of the scale (`mat-title-large`, `mat-title-medium`...)
- Material 3 theme (`mat.theme()` in `styles.scss`, palettes generated from the blue of the board in
  `_theme-colors.scss`): the components read the `--mat-sys-*` variables, so every component is themed
  without any setup. The `color` input of the components has no effect in Material 3: customize a
  component through its `mat.<component>-overrides()` mixin
- The theme follows the system, or the user's pick. `ThemeService`, and the script of `index.html`
  before the app starts, always set the theme shown in `data-theme` on the html element, which sets
  `color-scheme`: each color of Material and of the app is a `light-dark()` pair, resolved by it. Check
  a visual change in both themes

## Forms

- Every form uses Signal Forms (`@angular/forms/signals`): the model is a `signal`, and its field tree
  comes from `form(model, schema, { name })`. No `FormsModule` / `ngModel`, nor `ReactiveFormsModule` /
  `FormControl`
- The rules of a field (disabled, required, validators with their message...) go in the schema of
  `form()`, e.g. `required(path, { message: marker('...') })` or `disabled(path, { when: () => this.isSending() })`,
  not in bindings on the control. A message is the key of its translation (see Translations). A required text
  uses `requiredText(path, message)` (`modules/form/rules`): it also rejects a text of spaces only. Send a form through `submit()`, which touches its fields and runs
  the action only when the form is valid
- A page gives a field to a form component of `modules/form` (`<app-text-field [field]="setupForm.roomName"
  [label]="t('...')" />`), never a raw `mat-form-field`. Add the missing component there and reuse it
- A form component binds the field to the Material control itself (`<input matInput [formField]="field()">`):
  Material reads the state of the field from the control Signal Forms gives it, the asterisk of a required
  field and the error state of an invalid touched one included. It holds the outlined appearance and shows
  the message of the first error in a `mat-error`, translated with the values of the error as its params
  (`{maxLength}`)
- Name each form (`{ name: 'room-setup' }`): the names of its inputs derive from it. A spec finds a
  control by its label, `textFieldInput(fixture.nativeElement, 'Player name')` (`@testing/text-field.helper`),
  and types in its input

## Translations

- The app speaks the languages of `Language` (`services/language/enums/language.enum.ts`), English
  being the source: every text shown goes through a key of Transloco, translated in
  `src/i18n/<code>.json`, or in the files of its scope for a text of a game (see Scopes). The only
  exceptions are the debug panel of WebRTC (`modules/debug`) and the sound lab (`modules/sound-lab`), developer
  tooling, in English out of the keys: the room layout offers the debug panel, a floating button opening it in a
  bottom sheet, when `webrtcDebug` of the environment is on (`WEBRTC_DEBUG`: local and staging, not production)
- The offensive words the chat masks are no texts: lists of their own (`services/offensive-words/lists`), the same in
  every language, out of the keys and of the extraction, curated by the rules of their README
- `LanguageService` picks the language: the user's pick, kept in the local storage, else the first
  language of the browser the app speaks, else English. The menu next to the theme toggle switches it
  live: never reload the page to change it, a reload in a match reconnects the peers. The other tabs of
  the app follow it, as they follow the theme (`storageChanges()` of `helpers/stored-preference.helper.ts`)
- The keys are nested by feature (`rooms.open.title`, `chess.game.result.checkmate`). A key is a leaf or
  a parent, never both
- A template translates through the structural directive at its root (`*transloco="let t; prefix:
  'rooms.open'"`), or the `transloco` pipe for a lone text. A text holding an emphasis is html, bound
  with `[innerHTML]` (sanitized by Angular), with `<strong>` or `<em>` only: a link, a badge or an
  element with attributes stays in the template, the sentence around it split into keys of its own,
  rephrased when the order of the words would differ (a label before the link)
- A service, a helper or the code of a component gives the key of a text with its params
  (`TranslatableText`), never a translated text: translated once, it would not follow a change of the
  language. A key picked by the code is written in a `marker('...')` call
  (`@jsverse/transloco-keys-manager/marker`), for the extraction to find it; the pipe, the directive,
  `translate()` and `translateSignal()` need none with a literal key. A message of a form is such a key
- No translated text crosses the network: the API answers with codes (`RoomApiErrorMessage`), and each
  peer builds its texts from the codes of the chain. Keep it that way: every player sees the app in its
  own language
- The specs run in English (`src/test-providers.ts`, every language and every scope loaded for the specs
  switching to a language) and find the elements by their English text; a key missing from the
  translation throws.
  The extraction reads the specs too: never give `translate()` or `marker()` a literal key that does
  not exist in a spec, it would add it to the files. A spec needing a text of its own sets it with
  `TranslocoService.setTranslationKey()`

### Scopes

- The texts of a game are a Transloco scope, in files of their own (`src/i18n/<scope>/<code>.json`),
  loaded by the pages showing the game only: `chess` (the game, its presentation and its rules),
  `poker` (the Seventeen Poker), `roulette` (the 24-shot Russian roulette), `bid` (the Bid Poker), `minority` (the Minority
  Game), `contraband` (the Contraband), `eden` (the Garden of Eden), `fixed` (the Fixed Roulette), `infection` (the Infection Game), `taboo` (The Three Taboos), `cards` (the names of the cards and of the kinds of hands, shared by the card games) and `chat`. The rest is global, `home` included: it presents every game
- The route of a page provides the scopes of the games it holds (`provideTranslocoScope('chess',
  'chat')`: the chess page holds the chat), written as literals: the keys manager finds the scopes that
  way. Its `translationScopesGuard` loads them before the page shows, as the app loads its global
  texts before it starts: the first render has every text, the views and queries inside a `*transloco`
  included. Failing, it cancels the navigation: the page would show without its texts.
  `app.routes.spec.ts` checks the scopes of each route against `TranslationScope`
- A navigation shows the loader of the pages (`PageLoaderComponent`) until its page shows, while the
  translations and the code of the next one load: once the wait lasts 0.4 second (`LOADER_DELAY` of
  `helpers/signal.helper.ts`, through `heldFor()`), a quick one keeping the previous page
- A language picked in the menu loads with the scopes of every game (`LanguageService.use()`): every
  text switches at once, those of a page opened meanwhile included (`language.e2e.ts`). A ring turns
  around the icon of the menu while it loads, once the wait lasts `LOADER_DELAY` too. Failing, the app
  keeps its language, even when Transloco showed the new one by itself (it shows the language of a
  load succeeding after a failed one)
- A key of a scope starts with it (`chess.game.seat.free`): the extraction puts it in the files of the
  scope. A text shown out of the pages of its game (a notification) is global
- In the code, `marker()` gets the key of a scope without its scope, the scope as a literal third
  argument, and `scopedKey()` prefixes it for the app: `scopedKey(TranslationScope.CHESS,
  marker('game.turn.sync', undefined, 'chess'))`. The keys manager reads the scope of a key of the code
  from that argument only: a `marker('chess.game.turn.sync')` would land in the global files
- Adding a scope: its value in `TranslationScope`, its provider and the guard on the routes of its
  pages, its loaders in `translation.loader.ts`, its translations in `src/test-providers.ts`; the
  extraction creates its files

### Adding or changing a text

- Adding: write the key in the code, then run `npm run i18n:extract`. It adds the key to the file of
  every language (of its scope), valued `Missing value for '<key>'`: write its value in the eleven files, in the same
  commit. `translations.spec.ts` fails until then
- Changing the meaning of a text: rename its key. The extraction drops the former translations and the
  spec requires the new ones. Fixing its wording only: update the ten translations in the same commit
- Removing: remove the key from the code, then run `npm run i18n:extract`, which removes it from every
  file
- Never edit the keys of a file by hand nor reformat it: the CI runs the extraction and fails when it
  changes anything, a new file included
- Adding a language: its code in `Language`, its name in itself in `LANGUAGE_NAMES`, its loaders in
  `translation.loader.ts` and its translations in `src/test-providers.ts` (the global one and one per
  scope), its code in the `--langs` of `i18n:extract`, then its files, every key translated, and its
  column in the glossary below

### Rules of translation

Claude writes the translations of every new or changed key, into every language:

- The messages are ICU (messageformat). A param is `{name}`, never Transloco's `{{name}}`; a case made
  of a lone param (`other {{chain}}`) reads as one, so write it otherwise. A count is a plural with the
  categories of the language, never `=1`: `{count, plural, one {# room} other {# rooms}}`. Russian and
  Polish give `one`, `few`, `many` and `other`, Indonesian `other` only, the others `one` and `other` at
  least (in French, 0 is `one`). The spec rejects a category the language does not have
- An apostrophe right before a brace quotes it in ICU (`l'{name}` shows `{name}`): double it
  (`l''{name}`), or reword
- Keep the params and the html tags of the English value: `translations.spec.ts` checks both
- Follow the typography of the language: the quotes (English, Portuguese, Turkish and Indonesian
  “…”, French « … », Spanish, Russian and Italian «…», German „…“, Polish „…”) and, in French, a space
  before `:`, `;`, `!` and `?`
- Address the user as the apps of the language do: English _you_, French _vous_, Spanish _tú_,
  Portuguese of Brazil _você_, Portuguese of Portugal the third person (_introduza o seu nome_),
  German _du_, Russian _вы_, Turkish _siz_, Indonesian _Anda_, Polish and Italian the second person
  singular
- Translate `pt-PT` in the European norm, on its own, never as an adaptation of `pt-BR`: _ecrã_ /
  _tela_, _utilizador_ / _usuário_, _registo_ / _registro_, _espetador_ / _espectador_, _a aguardar_ /
  _aguardando_
- Keep a label or a button close to the length of the English one: the toolbar, the buttons of the game
  and the cards of the rooms hold on a phone
- Use the terms of the glossary, the same across the texts and the sessions. A term missing from it is
  added to it with the text using it

### Glossary

| English | fr | es | pt-BR | pt-PT | de | ru | tr | id | pl | it |
|---|---|---|---|---|---|---|---|---|---|---|
| check | échec | jaque | xeque | xeque | Schach | шах | şah | skak | szach | scacco |
| checkmate | échec et mat | jaque mate | xeque-mate | xeque-mate | Schachmatt | мат | şah mat | skakmat | szach-mat | scacco matto |
| stalemate | pat | rey ahogado | afogamento | afogamento | Patt | пат | pat | remis pat | pat | stallo |
| draw | nul | tablas | empate | empate | Remis | ничья | berabere | remis | remis | patta |
| castling | roque | enroque | roque | roque | Rochade | рокировка | rok | rokade | roszada | arrocco |
| en passant | prise en passant | captura al paso | en passant | captura en passant | en passant | взятие на проходе | geçerken alma | en passant | bicie w przelocie | presa en passant |
| promotion | promotion | coronación | promoção | promoção | Umwandlung | превращение | terfi | promosi | promocja | promozione |
| capture | capture | captura | captura | captura | Schlagen | взятие | alma | makan | bicie | cattura |
| pinned piece | pièce clouée | pieza clavada | peça cravada | peça cravada | gefesselte Figur | связанная фигура | açmazdaki taş | buah terpaku | związana bierka | pezzo inchiodato |
| move | coup | jugada | lance | jogada | Zug | ход | hamle | langkah | ruch | mossa |
| turn | tour | turno | turno | turno | Runde | ход | tur | giliran | tura | turno |
| synchronous turn | tour synchrone | turno sincronizado | turno sincronizado | turno sincronizado | synchrone Runde | синхронный ход | eşzamanlı tur | giliran serentak | tura synchroniczna | turno sincrono |
| intermediate turn | tour intermédiaire | turno intermedio | turno intermediário | turno intermédio | Zwischenrunde | промежуточный ход | ara tur | giliran antara | tura pośrednia | turno intermedio |
| pass (a turn) | passer | pasar | passar | passar | passen | пропустить | pas geç | lewati | pasuj | passa |
| piece | pièce | pieza | peça | peça | Figur | фигура | taş | buah | bierka | pezzo |
| pawn | pion | peón | peão | peão | Bauer | пешка | piyon | pion | pionek | pedone |
| king | roi | rey | rei | rei | König | король | şah | raja | król | re |
| queen (chess) | dame | dama | dama | dama | Dame | ферзь | vezir | menteri | hetman | donna |
| rook | tour | torre | torre | torre | Turm | ладья | kale | benteng | wieża | torre |
| bishop | fou | alfil | bispo | bispo | Läufer | слон | fil | gajah | goniec | alfiere |
| knight | cavalier | caballo | cavalo | cavalo | Springer | конь | at | kuda | skoczek | cavallo |
| square | case | casilla | casa | casa | Feld | поле | kare | petak | pole | casa |
| rank | rangée | fila | fileira | fila | Reihe | горизонталь | yatay sıra | baris | rząd | traversa |
| White / Black | les blancs / les noirs | las blancas / las negras | as brancas / as pretas | as brancas / as pretas | Weiß / Schwarz | белые / чёрные | Beyaz / Siyah | Putih / Hitam | białe / czarne | il Bianco / il Nero |
| win | victoire | victoria | vitória | vitória | Sieg | победа | galibiyet | menang | wygrana | vittoria |
| room | salle | sala | sala | sala | Raum | комната | oda | ruang | pokój | stanza |
| open rooms | salles ouvertes | salas abiertas | salas abertas | salas abertas | offene Räume | открытые комнаты | açık odalar | ruang terbuka | otwarte pokoje | stanze aperte |
| private / public room | salle privée / publique | sala privada / pública | sala privada / pública | sala privada / pública | privater / öffentlicher Raum | приватная / публичная комната | özel / herkese açık oda | ruang privat / publik | pokój prywatny / publiczny | stanza privata / pubblica |
| host | hôte | anfitrión | anfitrião | anfitrião | Gastgeber | хост | ev sahibi | tuan rumah | gospodarz | host |
| player | joueur | jugador | jogador | jogador | Spieler | игрок | oyuncu | pemain | gracz | giocatore |
| participant | participant | participante | participante | participante | Teilnehmer | участник | katılımcı | peserta | uczestnik | partecipante |
| spectator | spectateur | espectador | espectador | espetador | Zuschauer | зритель | izleyici | penonton | widz | spettatore |
| seat | place | puesto | lugar | lugar | Platz | место | yer | kursi | miejsce | posto |
| ready (before a match) | prêt | listo | pronto | pronto | bereit | готов | hazır | siap | gotowy | pronto |
| settings (of a match) | réglages | ajustes | configurações | definições | Einstellungen | настройки | ayarlar | pengaturan | ustawienia | impostazioni |
| password | mot de passe | contraseña | senha | palavra-passe | Passwort | пароль | şifre | kata sandi | hasło | password |
| chat | tchat | chat | bate-papo | chat | Chat | чат | sohbet | obrolan | czat | chat |
| private conversation | conversation privée | conversación privada | conversa privada | conversa privada | private Unterhaltung | приватная переписка | özel konuşma | percakapan privat | rozmowa prywatna | conversazione privata |
| unread (message) | non lu | sin leer | não lida | não lida | ungelesen | непрочитанное | okunmamış | belum dibaca | nieprzeczytana | non letto |
| hide (a player's messages) | masquer | ocultar | ocultar | ocultar | ausblenden | скрыть | gizlemek | sembunyikan | ukryć | nascondere |
| mute (a participant) | rendre muet | silenciar | silenciar | silenciar | stummschalten | заглушить | sustur | bisukan | wycisz | silenzia |
| mute (the sounds) | couper le son | silenciar | silenciar | silenciar | stummschalten | без звука | sesi kapat | bisukan | wycisz | silenzia |
| unmute | rendre la parole | quitar el silencio | tirar o silêncio | tirar o silêncio | Stummschaltung aufheben | снять заглушение | susturmayı kaldır | batalkan bisu | cofnij wyciszenie | riattiva |
| remove (from a room) | exclure | expulsar | remover | remover | entfernen | удалить | çıkarmak | mengeluarkan | usunąć | rimuovere |
| history | historique | historial | histórico | histórico | Verlauf | история | geçmiş | riwayat | historia | cronologia |
| server | serveur | servidor | servidor | servidor | Server | сервер | sunucu | server | serwer | server |
| cheating | triche | trampa | trapaça | batota | Betrug | жульничество | hile | curang | oszustwo | imbroglio |
| card | carte | carta | carta | carta | Karte | карта | kart | kartu | karta | carta |
| deck | paquet | baraja | baralho | baralho | Blatt | колода | deste | setumpuk kartu | talia | mazzo |
| hand (a deal of the match) | main | mano | mão | mão | Hand | раздача | el | tangan | rozdanie | mano |
| hand (the cards held) | main | mano | mão | mão | Hand | комбинация | el | kombinasi | układ | mano |
| match (of poker) | partie | partida | partida | partida | Partie | партия | maç | pertandingan | partia | partita |
| ace | as | as | ás | ás | Ass | туз | as | as | as | asso |
| king (card) | roi | rey | rei | rei | König | король | papaz | raja | król | re |
| queen (card) | dame | reina | dama | dama | Dame | дама | kız | ratu | dama | donna |
| jack | valet | jota | valete | valete | Bube | валет | vale | jack | walet | fante |
| spades | pique | picas | espadas | espadas | Pik | пики | maça | sekop | pik | picche |
| hearts | cœur | corazones | copas | copas | Herz | черви | kupa | hati | kier | cuori |
| diamonds | carreau | diamantes | ouros | ouros | Karo | бубны | karo | wajik | karo | quadri |
| clubs | trèfle | tréboles | paus | paus | Kreuz | трефы | sinek | keriting | trefl | fiori |
| face down | face cachée | boca abajo | virada para baixo | voltada para baixo | verdeckt | рубашкой вверх | kapalı | tertutup | zakryta | coperta |
| joker | joker | comodín | coringa | jóquer | Joker | джокер | joker | joker | joker | jolly |
| chip | jeton | ficha | ficha | ficha | Chip | фишка | fiş | chip | żeton | fiche |
| dealer | donneur | crupier | crupiê | croupier | Geber | дилер | krupiye | bandar | krupier | mazziere |
| shuffle | mélanger | barajar | embaralhar | baralhar | mischen | тасовать | karıştırmak | mengocok | tasować | mescolare |
| deal | distribuer | repartir | distribuir | distribuir | austeilen | сдавать | dağıtmak | membagikan | rozdawać | distribuire |
| key (of a card) | clé | clave | chave | chave | Schlüssel | ключ | anahtar | kunci | klucz | chiave |
| check (poker) | parler | pasar | mesa | passar | checken | чек | pas | cek | czekaj | passo |
| bet | miser / mise | apostar / apuesta | apostar / aposta | apostar / aposta | setzen / Einsatz | поставить / ставка | bahis | taruhan | postaw / stawka | punta / puntata |
| raise | relancer | subir | aumentar | aumentar | erhöhen | повысить | artır | naikkan | przebij | rilancia |
| call | suivre | igualar | pagar | pagar | mitgehen | уравнять | gör | ikut | sprawdź | vedi |
| fold | se coucher | retirarse | desistir | desistir | aussteigen | сбросить | çekil | menyerah | pas | lascia |
| ante | ante | ante | ante | ante | Ante | анте | ante | ante | ante | ante |
| pot | pot | bote | pote | pote | Pot | банк | pot | pot | pula | piatto |
| showdown | abattage | enfrentamiento | showdown | mostrar as cartas | Showdown | вскрытие | el açma | showdown | odkrycie kart | showdown |
| exchange (of cards) | échange | cambio | troca | troca | Tausch | обмен | değişim | tukar | wymiana | cambio |
| no contest | aucun vainqueur | mano nula | mão anulada | mão anulada | kein Spiel | без победителя | kazanan yok | tanpa pemenang | bez zwycięzcy | mano nulla |
| five of a kind | cinq identiques | repóker | quina | quina | Fünfling | покер | beşli | five of a kind | pięć jednakowych | pokerissimo |
| royal flush | quinte flush royale | escalera real | royal flush | sequência real | Royal Flush | роял-флеш | royal floş | royal flush | poker królewski | scala reale |
| straight flush | quinte flush | escalera de color | straight flush | sequência de cor | Straight Flush | стрит-флеш | sıralı floş | straight flush | poker | scala colore |
| four of a kind | carré | póker | quadra | póquer | Vierling | каре | kare | four of a kind | kareta | poker |
| full house | full | full | full house | full house | Full House | фулл-хаус | full | full house | full | full |
| flush | couleur | color | flush | cor | Flush | флеш | floş | flush | kolor | colore |
| straight | quinte | escalera | sequência | sequência | Straße | стрит | kent | straight | strit | scala |
| three of a kind | brelan | trío | trinca | trio | Drilling | сет | üçlü | three of a kind | trójka | tris |
| two pair | double paire | doble pareja | dois pares | dois pares | zwei Paare | две пары | döper | two pair | dwie pary | doppia coppia |
| one pair | paire | pareja | um par | par | ein Paar | пара | per | one pair | para | coppia |
| high card | carte haute | carta alta | carta alta | carta alta | höchste Karte | старшая карта | yüksek kart | high card | wysoka karta | carta alta |
| revolver | revolver | revólver | revólver | revólver | Revolver | револьвер | altıpatlar | revolver | rewolwer | revolver |
| chamber | chambre | recámara | câmara | câmara | Kammer | гнездо | hazne | kamar | komora | camera |
| bullet | balle | bala | bala | bala | Kugel | пуля | mermi | peluru | kula | proiettile |
| cylinder | barillet | tambor | tambor | tambor | Trommel | барабан | tambur | silinder | bęben | tamburo |
| shoot | tirer | disparar | atirar | disparar | abdrücken | выстрелить | ateş etmek | tembak | strzelić | sparare |
| death | mort | muerte | morte | morte | Tod | смерть | ölüm | kematian | śmierć | morte |
| spin (the cylinder) | faire tourner | girar | girar | rodar | drehen | крутить | çevirmek | memutar | zakręcić | far girare |
| load (the bullets) | charger | cargar | carregar | carregar | laden | зарядить | doldurmak | mengisi | załadować | caricare |
| bank | banque | banca | banca | banca | Bank | казна | banka | bank | bank | banco |
| bankrupt (go) | faire faillite | caer en bancarrota | ir à falência | ir à falência | bankrott | банкрот | iflas etmek | bangkrut | bankrut | in bancarotta |
| lot (of cards) | lot | lote | lote | lote | Los | лот | lot | lot | pakiet | lotto |
| bid | enchère / enchérir | puja / pujar | lance / dar um lance | licitação / licitar | Gebot / bieten | ставка | teklif | tawaran | oferta / licytować | offerta |
| auction | enchères | subasta | leilão | leilão | Auktion | аукцион | açık artırma | lelang | licytacja | asta |
| envelope (of a bid) | enveloppe | sobre | envelope | envelope | Umschlag | конверт | zarf | amplop | koperta | busta |
| sold / unsold (a lot) | adjugé / invendu | adjudicado / sin vender | arrematado / não vendido | adjudicado / não vendido | verkauft / unverkauft | продано / не продано | satıldı / satılmadı | terjual / tak terjual | sprzedano / niesprzedane | aggiudicato / invenduto |
| catalogue (of the lots) | catalogue | catálogo | catálogo | catálogo | Katalog | каталог | katalog | katalog | katalog | catalogo |
| dealing session | séance de distribution | ronda de reparto | rodada de distribuição | ronda de distribuição | Verteilungsrunde | раунд раздачи | dağıtım turu | sesi pembagian | runda rozdania | sessione di distribuzione |
| change session | séance d'échange | ronda de cambio | rodada de troca | ronda de troca | Tauschrunde | раунд обмена | değişim turu | sesi tukar | runda wymiany | sessione di cambio |
| discard | défausser | descartar | descartar | descartar | abwerfen | сбросить | atmak | membuang | odrzucić | scartare |
| seller (of a lot) | vendeur | vendedor | vendedor | vendedor | Verkäufer | продавец | satıcı | penjual | sprzedawca | venditore |
| pig (the last ones) | cochon | cerdo | porco | porco | Schwein | свинья | domuz | babi | świnia | maiale |
| coin | pièce | moneda | moeda | moeda | Münze | монета | jeton | koin | moneta | moneta |
| question | question | pregunta | pergunta | pergunta | Frage | вопрос | soru | pertanyaan | pytanie | domanda |
| ask (a question) | poser | hacer | fazer | fazer | stellen | задать | sormak | mengajukan | zadać | fare |
| vote | vote / voter | voto / votar | voto / votar | voto / votar | Stimme / abstimmen | голос / голосовать | oy / oy vermek | suara / memberi suara | głos / głosować | voto / votare |
| yes / no (a vote) | oui / non | sí / no | sim / não | sim / não | Ja / Nein | да / нет | evet / hayır | ya / tidak | tak / nie | sì / no |
| majority | majorité | mayoría | maioria | maioria | Mehrheit | большинство | çoğunluk | mayoritas | większość | maggioranza |
| minority | minorité | minoría | minoria | minoria | Minderheit | меньшинство | azınlık | minoritas | mniejszość | minoranza |
| tie (of a vote) | égalité | empate | empate | empate | Gleichstand | равенство голосов | eşitlik | seri | równa liczba głosów | parità |
| unanimous (vote) | unanime | unánime | unânime | unânime | einstimmig | единогласный | oybirliği | bulat | jednogłośny | unanime |
| eliminated | éliminé | eliminado | eliminado | eliminado | ausgeschieden | выбывший | elenmiş | tersingkir | wyeliminowany | eliminato |
| elimination (the variant) | élimination | eliminación | eliminação | eliminação | Ausscheidung | на выбывание | eleme | eliminasi | eliminacja | eliminazione |
| score (the variant) / points | score / points | puntuación / puntos | pontuação / pontos | pontuação / pontos | Punktestand / Punkte | на очки / очки | skor / puan | skor / poin | wynik / punkty | punteggio / punti |
| round (of the score variant) | manche | ronda | rodada | ronda | Durchgang | раунд | raunt | ronde | runda | manche |
| variant | variante | variante | variante | variante | Variante | вариант | varyant | varian | wariant | variante |
| prize pool | cagnotte | premio | prêmio | prémio | Preisgeld | призовой фонд | ödül havuzu | hadiah | pula nagród | montepremi |
| million | million | millón | milhão | milhão | Million | миллион | milyon | juta | milion | milione |
| smuggler | passeur | contrabandista | contrabandista | contrabandista | Schmuggler | контрабандист | kaçakçı | penyelundup | przemytnik | contrabbandiere |
| inspector | inspecteur | inspector | inspetor | inspetor | Inspektor | инспектор | müfettiş | inspektur | inspektor | ispettore |
| customs | douane | aduana | alfândega | alfândega | Zoll | таможня | gümrük | pabean | kontrola celna | dogana |
| trunk | malle | maleta | mala | mala | Koffer | чемодан | bavul | koper | walizka | valigia |
| ATM | distributeur | cajero | caixa eletrônico | multibanco | Geldautomat | банкомат | ATM | ATM | bankomat | bancomat |
| account (in the third country) | compte | cuenta | conta | conta | Konto | счёт | hesap | rekening | konto | conto |
| third country | pays tiers | tercer país | terceiro país | país terceiro | Drittland | третья страна | üçüncü ülke | negara ketiga | kraj trzeci | paese terzo |
| Northern / Southern country | pays du Nord / du Sud | país del Norte / del Sur | país do Norte / do Sul | país do Norte / do Sul | Nordland / Südland | Северная / Южная страна | Kuzey / Güney ülkesi | negara Utara / Selatan | kraj Północy / Południa | paese del Nord / del Sud |
| game (of Contraband or the Fixed Roulette, one round of the match) | manche | ronda | rodada | ronda | Durchgang | раунд | raunt | ronde | runda | manche |
| Classic / Gold Rush (the variants) | classique / Ruée vers l'or | clásica / Fiebre del oro | clássica / Corrida do ouro | clássica / Corrida ao ouro | klassisch / Goldrausch | классический / «Золотая лихорадка» | klasik / Altına hücum | klasik / Demam emas | klasyczny / Gorączka złota | classica / Corsa all'oro |
| pass (the call) | laisser passer | dejar pasar | deixar passar | deixar passar | durchlassen | пропустить | geçirmek | loloskan | przepuścić | lasciar passare |
| doubt (the call) | douter | dudar / duda | duvidar | duvidar | zweifeln / Zweifel | сомнение | şüphe / şüphelenmek | ragukan | wątpić / wątpienie | dubitare / dubbio |
| check (Gold Rush) | contrôler | registrar | revistar | revistar | kontrollieren | досмотреть | kontrol etmek | periksa | skontrolować | controllare |
| gold bar | lingot d'or | lingote de oro | barra de ouro | barra de ouro | Goldbarren | золотой слиток | altın külçe | batangan emas | sztabka złota | lingotto d'oro |
| iron bar | lingot de fer | lingote de hierro | barra de ferro | barra de ferro | Eisenbarren | железный слиток | demir külçe | batangan besi | sztabka żelaza | lingotto di ferro |
| indemnity | indemnité | indemnización | indenização | indemnização | Entschädigung | компенсация | tazminat | ganti rugi | odszkodowanie | indennizzo |
| seize | saisir | confiscar | confiscar | apreender | beschlagnahmen | конфисковать | el koymak | menyita | skonfiskować | sequestrare |
| balance (of a player) | solde | saldo | saldo | saldo | Saldo | баланс | bakiye | saldo | saldo | saldo |
| offensive word | mot offensant | palabra ofensiva | palavra ofensiva | palavra ofensiva | anstößiges Wort | оскорбительное слово | kaba kelime | kata kasar | obraźliwe słowo | parola offensiva |
| link (a web address) | lien | enlace | link | ligação | Link | ссылка | bağlantı | tautan | link | link |
| Garden of Eden | jardin d'Éden | Jardín del Edén | Jardim do Éden | Jardim do Éden | Garten Eden | Эдемский сад | Aden Bahçesi | Taman Eden | Ogród Eden | Giardino dell'Eden |
| apple | pomme | manzana | maçã | maçã | Apfel | яблоко | elma | apel | jabłko | mela |
| gold / silver / red (apple) | d'or / d'argent / rouge | de oro / de plata / roja | de ouro / de prata / vermelha | de ouro / de prata / vermelha | golden / silbern / rot | золотое / серебряное / красное | altın / gümüş / kırmızı | emas / perak / merah | złote / srebrne / czerwone | d'oro / d'argento / rossa |
| seal (an apple) | sceller | sellar | selar | selar | versiegeln | запечатать | mühürlemek | menyegel | zapieczętować | sigillare |
| loss of paradise | perte du paradis | pérdida del paraíso | perda do paraíso | perda do paraíso | Verlust des Paradieses | потеря рая | cennetin kaybı | kehilangan surga | utrata raju | perdita del paradiso |
| out (after the loss of paradise) | exclu | expulsado | expulso | expulso | verbannt | изгнан | kovuldu | terusir | wygnany | espulso |
| starting money | fonds de départ | dinero inicial | dinheiro inicial | dinheiro inicial | Startgeld | стартовый капитал | başlangıç parası | modal awal | kapitał początkowy | capitale iniziale |
| Fixed Roulette | roulette fixe | ruleta fija | roleta fixa | roleta fixa | festes Roulette | неподвижная рулетка | sabit rulet | rulet tetap | nieruchoma ruletka | roulette fissa |
| croupier (of the Fixed Roulette) | croupier | crupier | crupiê | croupier | Croupier | крупье | krupiye | bandar | krupier | croupier |
| punter | parieur | apostador | apostador | apostador | Pointeur | понтёр | bahisçi | petaruh | obstawiający | puntatore |
| pocket (of the wheel) | case | casilla | casa | casa | Fach | ячейка | bölme | kantong | przegródka | casella |
| ball | bille | bola | bola | bola | Kugel | шарик | top | bola | kulka | pallina |
| wheel | roue | rueda | roda | roda | Rad | колесо | çark | roda | koło | ruota |
| Infection Game | jeu de l'infection | juego de la infección | jogo da infecção | jogo da infeção | Infektionsspiel | «Заражение» | Enfeksiyon Oyunu | Permainan Infeksi | gra w infekcję | gioco dell'infezione |
| infected / healthy | infecté / sain | infectado / sano | infectado / saudável | infetado / saudável | infiziert / gesund | заражён / здоров | enfekte / sağlıklı | terinfeksi / sehat | zakażony / zdrowy | infetto / sano |
| first infected | premier infecté | primer infectado | primeiro infectado | primeiro infetado | zuerst infiziert | первый заражённый | ilk enfekte | terinfeksi pertama | pierwszy zakażony | primo infetto |
| vaccine | vaccin | vacuna | vacina | vacina | Impfstoff | вакцина | aşı | vaksin | szczepionka | vaccino |
| contact (of two devices) | contact | contacto | contato | contacto | Kontakt | контакт | temas | kontak | kontakt | contatto |
| touch (a player) | toucher | tocar | tocar | tocar | berühren | коснуться | dokunmak | menyentuh | dotknąć | toccare |
| device (of a player) | appareil | dispositivo | aparelho | dispositivo | Gerät | устройство | cihaz | perangkat | urządzenie | dispositivo |
| hall | hall | vestíbulo | saguão | átrio | Halle | холл | salon | aula | hol | atrio |
| check room | salle de contrôle | sala de control | sala de exame | sala de exame | Kontrollraum | комната проверки | kontrol odası | ruang pemeriksaan | pokój kontroli | sala di controllo |
| isolated room | salle isolée | sala aislada | sala isolada | sala isolada | Isolierraum | изолированная комната | izole oda | ruang isolasi | izolowany pokój | stanza isolata |
| notebook (of the local player) | carnet | cuaderno | caderno | caderno | Notizbuch | блокнот | not defteri | buku catatan | notes | taccuino |
| The Three Taboos | Les Trois Tabous | Los Tres Tabúes | Os Três Tabus | Os Três Tabus | Die drei Tabus | «Три табу» | Üç Tabu | Tiga Tabu | Trzy Tabu | I Tre Tabù |
| taboo | tabou | tabú | tabu | tabu | Tabu | табу | tabu | tabu | tabu | tabù |
| true / false (a taboo) | vrai / faux | verdadero / falso | verdadeiro / falso | verdadeiro / falso | echt / falsch | настоящее / ложное | gerçek / sahte | asli / palsu | prawdziwe / fałszywe | vero / falso |
| attack | attaque | ataque | ataque | ataque | Angriff | атака | saldırı | serangan | atak | attacco |
| attacker / defender | attaquant / défenseur | atacante / defensor | atacante / defensor | atacante / defensor | Angreifer / Verteidiger | нападающий / защитник | saldıran / savunan | penyerang / pihak bertahan | atakujący / broniący | attaccante / difensore |
| out (a taboo broken) | out | out | out | out | Out | аут | out | out | out | out |
| finish (the attack) | terminer | terminar | terminar | terminar | beenden | завершить | bitirmek | selesai | zakończyć | terminare |
| split (of the money) | partage | reparto | divisão | divisão | Aufteilung | раздел | bölüşüm | pembagian | podział | divisione |
| bluff | bluff | farol | blefe | bluff | Bluff | блеф | blöf | gertakan | blef | bluff |
| vault | chambre forte | cámara acorazada | caixa-forte | caixa-forte | Tresorraum | хранилище | kasa dairesi | ruang brankas | skarbiec | caveau |
| sudden death | mort subite | muerte súbita | morte súbita | morte súbita | Sudden Death | внезапная смерть | ani ölüm | sudden death | nagła śmierć | morte improvvisa |
| ranking / standings | classement | clasificación | classificação | classificação | Rangliste | рейтинг | sıralama | peringkat | klasyfikacja | classifica |

## APIs

- A page reaches the APIs once a person is on it (`VisitorPresenceService`, listening as soon as the
  app starts: a gesture, a reload, a navigation of the app), never on its load alone: a bot rendering
  it, a crawler running JavaScript, would wake the paused database
- No health check: the first request wakes the database, a request awaited 3 seconds tells the server
  boots (`ServerBootingComponent`), and a list failed by the server (or the network) is asked again 2
  seconds later, while the page is visible, 5 times in a row at most: then it tells it failed (offline, or
  refused). The notice shows while no list is shown only: a page asking the list keeps the server awake
- A room is created or joined once the list answered (`OpenRoomsComponent.whenServerReady()`), and no list is
  asked meanwhile (a list shown refreshed included), the room given last only, the button creating one disabled
  meanwhile: the list, asked at the first gesture, wakes the database, which a deep sleep keeps asleep longer than
  the retries of `sendmessage`
- During a game, the host pings its socket every 3 minutes (`WebSocketService.PING_INTERVAL`): the `ping`
  lambda renews the lease of its room (20 minutes without ping, the room ends), and keeps the database awake,
  which pauses 5 minutes after the last request, so its closing is always seen
- A gesture tells a person only when trusted (`event.isTrusted`): a script, a crawler for one, dispatches
  untrusted events. A click is one: the button of a screen reader sends a click only
- The specs run as a person on the page (`VisitorPresenceMock` of `src/test-providers.ts`); a spec of a
  page without one provides `new VisitorPresenceMock(false)`

## Testing

- Keep 100% line and branch coverage: every commit and push must leave `npm run test:ci` fully
  covered (report in `coverage/game-app/lcov.info`), so new or changed code ships with its specs
- Enforced by `coverageThresholds` in `angular.json`: `npm run test:ci` fails below 100%
- SonarCloud reports coverage on the PR's new code; it must stay at 100% there too
- A spec opening a real Material bottom sheet provides `MATERIAL_ANIMATIONS` `{ animationsDisabled: true }`
  (jsdom runs no animation: the sheet would never close; disabled, it closes on the next turn of the event loop,
  awaited with `vi.waitFor`) and a stub of `BreakpointObserver` (the media queries of jsdom have no listener), as
  `webrtc-debug-button.component.spec.ts`. Escape, Material's own, is checked by the e2e

## Project Structure

- Import shortcut `@app/*`for `src/app/*`
- Import shortcut `@testing/*` for `src/testing/*`
- Import shortcut `@protocol/*` for `../../shared/room-socket-protocol/*`: the WebSocket message types
  and the paths of the HTTP API, shared with the API, never duplicated in the app

## Common Patterns

- Use enum constants for type safety
- A game committing then revealing its moves whose table holds the game back while it reveals a result (envelopes,
  ballots, a trunk...) goes through `heldReveal` (`modules/commit-reveal/helpers`), giving its steps and their times
  only. Its specs run the timer of the steps with `revealTimer` (`@testing/reveal-timer`). The Fixed Roulette is the
  exception: its ball is over with its animation, not after a time
