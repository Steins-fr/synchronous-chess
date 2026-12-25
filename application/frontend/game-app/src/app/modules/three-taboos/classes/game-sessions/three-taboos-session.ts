import { computed, Signal, signal } from '@angular/core';
import { ChatMessengerType } from '@app/modules/chat-page/components/chat/chat.component';
import { Applied } from '@app/modules/commit-reveal/classes/applied';
import { CommitRevealSession } from '@app/modules/commit-reveal/classes/commit-reveal-session';
import { CommitmentPart, drawSalt, isCommitment } from '@app/modules/commit-reveal/classes/commitment';
import { PlayedCommitRevealGame } from '@app/modules/commit-reveal/classes/played-commit-reveal-game';
import { CheatReason } from '@app/services/room-manager/classes/room/block-room/anti-cheat/cheat-report';
import { ChainClock } from '@app/services/room-manager/classes/room/chain-clock';
import { Room } from '@app/services/room-manager/classes/room/room';
import { AppMessage } from '@app/services/room-manager/classes/webrtc/messages/room-message';
import { merge, Subscription } from 'rxjs';
import { Trunk, TRUNKS } from '../rules/attack';
import { familyOf, Taboo } from '../rules/taboo';
import { ThreeTaboosGameState, ThreeTaboosPhase, Truth } from '../rules/three-taboos-game-state';
import {
    drawAttacker, isCard, isMoney, isSetup, THREE_TABOOS_RULES, ThreeTaboosRules, ThreeTaboosSetup,
} from '../rules/three-taboos-rules';
import { ChatJudge } from './chat-judge';
import {
    CardMessage, RevealMessage, SplitMessage, THREE_TABOOS_TYPES, ThreeTaboosMessage, ThreeTaboosPayloads,
    TTGameSessionType, TurnKey,
} from './three-taboos-messages';

/** A match of The Three Taboos in the room */
export type PlayedThreeTaboosGame = PlayedCommitRevealGame<ThreeTaboosGameState, ThreeTaboosSetup>;

export interface ThreeTaboosSessionOptions {
    /** The rules of the game: the ones of the drama, its times shortened, by default */
    readonly rules?: ThreeTaboosRules;
}

/** The card a defender composes: its taboos are public, the rest secret */
export interface ComposedCard {
    readonly taboos: ReadonlyArray<Taboo>;
    /** The index of the true taboo, null when none is */
    readonly truth: Truth;
    /** The money of the left trunk, in millions: the rest goes to the right one */
    readonly left: number;
}

enum SealKind {
    TRUTH = 'truth',
    SPLIT = 'split',
}

/** A secret of the local player, the defender of a turn, kept to reveal it */
type Seal =
    | { readonly kind: SealKind.TRUTH; readonly truth: Truth; readonly salt: string }
    | { readonly kind: SealKind.SPLIT; readonly left: number; readonly salt: string };

/** Each turn seals two values, revealed apart */
type SealKey = `${ SealKind }:${ number }`;

/** The phases of an attack, until the turn is settled */
const ATTACK_PHASES: ReadonlyArray<ThreeTaboosPhase | undefined> = [ThreeTaboosPhase.ATTACK, ThreeTaboosPhase.SPLITTING, ThreeTaboosPhase.REVEALING];

/**
 * The Three Taboos in a room: a duel of thieves. The participants take the two seats themselves; the first one seated picks
 * the settings, and the match starts once both players are ready. The players draw its seed at once, which draws the first
 * attacker, alike on every page. In each turn, the defender gives a card of taboos with two commitments, one to the taboo
 * which is true, one to the split of its money between its trunks; the attacker acts, both players talk; the page of the
 * defender reveals the split once a trunk opens, and the true taboo as soon as it is broken, else once the attack is over.
 * No participant, the sequencer included, reads them before.
 *
 * The attack runs in real time: the time of each block of the chain counts before what it holds, and ends the attack once
 * over. What the players write in the chat is judged as their acts, on the same chain: the first act breaking the true
 * taboo is the out, on every page, whenever the reveal comes.
 *
 * A phase waiting for the defender closes as soon as it answered, else once its time is over: a player claims it, and the
 * defender is out.
 */
export class ThreeTaboosSession extends CommitRevealSession<
    typeof THREE_TABOOS_TYPES, ThreeTaboosPayloads, ThreeTaboosRules, ThreeTaboosGameState, ThreeTaboosSetup, PlayedThreeTaboosGame, SealKey, Seal
> {
    /** The setup of the match, once it started */
    public readonly setup: Signal<Readonly<ThreeTaboosSetup> | null> = computed((): Readonly<ThreeTaboosSetup> | null => this.played().setup());
    /** The local player plays the match in progress: leaving it asks to confirm */
    public readonly inMatch: Signal<boolean> = computed((): boolean => this.myIndex() !== null && this.started() && !this.over());

    /** The attacker of the turn, once the seed is drawn */
    public readonly attacker: Signal<string | null> = computed((): string | null => this.nameOf(this.game()?.attacker()));
    /** The defender of the turn, once the seed is drawn */
    public readonly defender: Signal<string | null> = computed((): string | null => this.nameOf(this.game()?.defender()));

    /** Whether the local player may give its card: the defender of the turn, not committed yet */
    public readonly canCompose: Signal<boolean> = computed((): boolean => {
        const game: ThreeTaboosGameState | null = this.game();
        return !this._sending() && game?.phase() === ThreeTaboosPhase.COMPOSING && game.defender() === this.myIndex();
    });
    /** Whether the local player may act: the attacker, its attack going on */
    public readonly canAttack: Signal<boolean> = computed((): boolean => {
        const game: ThreeTaboosGameState | null = this.game();
        return !this._sending() && game?.phase() === ThreeTaboosPhase.ATTACK && game.attacker() === this.myIndex();
    });

    /** The secrets of the card on the table, when the local player gave it: only its page knows them until their reveal */
    public readonly mySecrets: Signal<Readonly<Pick<ComposedCard, 'truth' | 'left'>> | null> = computed(() => {
        const turn: number | null = this.defendedTurn();
        const truth: Readonly<Seal> | undefined = this._seals().get(`${ SealKind.TRUTH }:${ turn ?? -1 }`);
        const split: Readonly<Seal> | undefined = this._seals().get(`${ SealKind.SPLIT }:${ turn ?? -1 }`);
        // The seal of a split revealed is gone, a page reloaded included: the split is public from then
        const left: number | null = this.game()?.attack()?.left ?? (split?.kind === SealKind.SPLIT ? split.left : null);
        return truth?.kind === SealKind.TRUTH && left !== null ? { truth: truth.truth, left } : null;
    });
    /** The page lost the secrets of the card the local player gave: it can not reveal them */
    public readonly secretsLost: Signal<boolean> = computed((): boolean => this.defendedTurn() !== null && this.mySecrets() === null);

    /** The time of the chain, by the clock of this page: the attack runs on it */
    public readonly clock = new ChainClock();
    // Read as the messages come: the ones before it in the queue may hold it
    private readonly clockSubscription: Subscription = merge(...this.config.messages.map((type: keyof ThreeTaboosPayloads) => this.room.messenger(type)))
        .subscribe((message: AppMessage) => this.clock.observe(this.room, message));
    /** What each participant wrote last, as every page shows it in the chat */
    private readonly _said = signal<ReadonlyMap<string, string>>(new Map());
    public readonly said: Signal<ReadonlyMap<string, string>> = this._said.asReadonly();
    /** What the players write counts by the rules of the chat, for the whole room: its matches come one after the other */
    private readonly chat = new ChatJudge();

    public constructor(room: Room<ThreeTaboosPayloads>, options: ThreeTaboosSessionOptions = {}) {
        const rules: ThreeTaboosRules = options.rules ?? THREE_TABOOS_RULES;
        super(room, {
            rules,
            defaultSetup: { attacks: rules.defaultAttacks, attackTime: rules.defaultAttackTime },
            types: THREE_TABOOS_TYPES,
            messages: [...Object.values(TTGameSessionType), ...Object.values(ChatMessengerType)],
            // The reveals come by themselves, and the players write while an act is on its way
            automatic: [TTGameSessionType.SPLIT, TTGameSessionType.REVEAL, ...Object.values(ChatMessengerType)],
            sealKind: 'taboos',
            played: (index: number, attempt: number): PlayedThreeTaboosGame => new PlayedCommitRevealGame(index, attempt),
        });
    }

    public override destroy(): void {
        super.destroy();
        this.clockSubscription.unsubscribe();
    }

    /** The seconds the phase in progress lasted already, on the chain: a page reloaded goes on with its time */
    public phaseElapsed(): number {
        return Math.min(this.phaseTime(), Math.max(0, Math.floor((this.clock.now() - this.openedAt) / 1000)));
    }

    /** The first player seated picks the settings of the match */
    public configure(setup: Readonly<ThreeTaboosSetup>): void {
        this.matchStart.pick(setup);
        this.room.transmitMessage(TTGameSessionType.SETUP, setup);
    }

    /** The defender gives its card, the true taboo and the split of its money sealed */
    public async compose({ taboos, truth, left }: ComposedCard): Promise<void> {
        const game: ThreeTaboosGameState | null = this.game();
        if (game === null || !this.canCompose() || !isCard(this.rules, taboos, game.cardContext())
            || !isMoney(left, 0, game.cardContext().money) || (truth !== null && (!taboos[truth] || this.isSpent(game, taboos[truth])))) {
            return;
        }

        // The turn of the card, fixed before the hashes: a timeout applied meanwhile moves to the next one
        const me: number = game.defender();
        const key: TurnKey = this.turnKey(game);
        const truthSeal: Seal = { kind: SealKind.TRUTH, truth, salt: drawSalt() };
        const splitSeal: Seal = { kind: SealKind.SPLIT, left, salt: drawSalt() };
        const card: CardMessage = { ...key, taboos, truth: '', split: '' };
        // Both at once: a card applied between the two, sent before a reload, would leave a secret of each
        await Promise.all([
            this.seal(`${ SealKind.TRUTH }:${ key.turn }`, truthSeal, this.truthPreimage(key.turn, truth, truthSeal.salt, me),
                (commitment: string) => { card.truth = commitment; }),
            this.seal(`${ SealKind.SPLIT }:${ key.turn }`, splitSeal, this.splitPreimage(key.turn, left, splitSeal.salt, me),
                (commitment: string) => { card.split = commitment; }),
        ]);
        this.room.transmitMessage(TTGameSessionType.CARD, card);
    }

    public openTrunk(trunk: Trunk): void {
        this.attackWith((key: TurnKey) => this.room.transmitMessage(TTGameSessionType.OPEN, { ...key, trunk }));
    }

    public closeTrunk(trunk: Trunk): void {
        this.attackWith((key: TurnKey) => this.room.transmitMessage(TTGameSessionType.CLOSE, { ...key, trunk }));
    }

    /** @param amount in millions, held by the trunk: any other one is not sent */
    public takeFrom(trunk: Trunk, amount: number): void {
        if (isMoney(amount, 1, this.game()?.trunks()?.[trunk] ?? 0)) {
            this.attackWith((key: TurnKey) => this.room.transmitMessage(TTGameSessionType.TAKE, { ...key, trunk, amount }));
        }
    }

    public finish(): void {
        this.attackWith((key: TurnKey) => this.room.transmitMessage(TTGameSessionType.FINISH, key));
    }

    protected override async apply(message: ThreeTaboosMessage): Promise<void> {
        switch (message.type) {
            case TTGameSessionType.SEAT:
                this.tableSeats.onSeat(message);
                break;
            case TTGameSessionType.UNSEAT:
                this.tableSeats.onUnseat(message);
                break;
            case TTGameSessionType.SETUP:
                this.onSetup(message, this.setupOf(message.payload));
                break;
            case TTGameSessionType.READY:
                this.onReady(message);
                break;
            case TTGameSessionType.DRAW:
                await this.onDraw(message);
                break;
            case TTGameSessionType.CARD:
                this.onCard(message);
                break;
            case TTGameSessionType.OPEN:
            case TTGameSessionType.CLOSE:
            case TTGameSessionType.TAKE:
            case TTGameSessionType.FINISH:
                this.onAttack(message);
                break;
            case TTGameSessionType.SPLIT:
                await this.onSplit(message);
                break;
            case TTGameSessionType.REVEAL:
                await this.onReveal(message);
                break;
            case TTGameSessionType.TIMEOUT:
                this.onTimeout(message);
                break;
            case TTGameSessionType.REMATCH:
                this.onRematch(message.from, message.payload.game);
                break;
            case ChatMessengerType.CHAT_MESSAGE:
                this.onChatMessage(message);
                break;
            case ChatMessengerType.MODERATION:
                this.chat.moderate(message, this.room.sequencedBy(message), this.now);
                break;
        }
    }

    /** The time of the attack is over at the time of a block, before what it holds */
    protected override elapse(): void {
        this.game()?.elapse(this.now);
    }

    /** Both seats taken */
    protected override enough(): boolean {
        return this.tableSeats.taken().length === this.rules.seats;
    }

    /** The match: its seed draws its first attacker */
    protected override async drawGame(seed: string): Promise<ThreeTaboosGameState> {
        return new ThreeTaboosGameState(this.rules, this.setup() as ThreeTaboosSetup, await drawAttacker(seed, this.rules));
    }

    /**
     * The secret of the defender to reveal: the true taboo as soon as it is broken, before a split it makes useless, or
     * once the attack is over; the split of its money once a trunk opens. Its own page only knows the first one
     */
    protected override revealKey(game: ThreeTaboosGameState): SealKey | null {
        const phase: ThreeTaboosPhase = game.phase();
        const truth: Truth = this.mySecrets()?.truth ?? null;
        if (phase === ThreeTaboosPhase.REVEALING || (truth !== null && (game.breaks()[truth] ?? null) !== null)) {
            return `${ SealKind.TRUTH }:${ game.turn() }`;
        }
        return phase === ThreeTaboosPhase.SPLITTING ? `${ SealKind.SPLIT }:${ game.turn() }` : null;
    }

    /** The defender reveals its secrets, the attack going on too: no player is awaited then */
    protected override owesReveal(game: ThreeTaboosGameState, me: number): boolean {
        return game.defender() === me;
    }

    protected override transmitReveal(game: ThreeTaboosGameState, seal: Readonly<Seal>): void {
        const { salt } = seal;
        if (seal.kind === SealKind.TRUTH) {
            this.room.transmitMessage(TTGameSessionType.REVEAL, { ...this.turnKey(game), truth: seal.truth, salt });
        } else {
            this.room.transmitMessage(TTGameSessionType.SPLIT, { ...this.turnKey(game), left: seal.left, salt });
        }
    }

    /** The turn the local player defends, its card on the table: none otherwise */
    private defendedTurn(): number | null {
        const game: ThreeTaboosGameState | null = this.game();
        return game !== null && game.attack() !== null && game.defender() === this.myIndex() ? game.turn() : null;
    }

    private nameOf(player: number | undefined): string | null {
        return player === undefined ? null : this.players()[player];
    }

    private turnKey(game: ThreeTaboosGameState): TurnKey {
        return { ...this.round(), turn: game.turn() };
    }

    /** The family of a taboo gave a true one to the defender already */
    private isSpent(game: ThreeTaboosGameState, taboo: Taboo): boolean {
        return game.spent()[game.defender()].includes(familyOf(taboo));
    }

    /** The settings of a message as the rules offer them, undefined else */
    private setupOf({ attacks, attackTime }: Readonly<ThreeTaboosSetup>): Readonly<ThreeTaboosSetup> | undefined {
        const setup: Record<keyof ThreeTaboosSetup, unknown> = { attacks, attackTime };
        return isSetup(this.rules, setup) ? setup : undefined;
    }

    /** The local player, the attacker, acts: once at a time, its act back from the chain before the next one */
    private attackWith(transmit: (key: TurnKey) => void): void {
        const game: ThreeTaboosGameState | null = this.game();
        if (game !== null && this.canAttack()) {
            this._sending.set(true);
            transmit(this.turnKey(game));
        }
    }

    /** The commitment to the true taboo: the match, the defender, the turn and the index of the taboo, with a salt */
    private truthPreimage(turn: number, truth: unknown, salt: string, defender: number): ReadonlyArray<CommitmentPart> {
        const none: string = truth === null ? 'none' : '';
        return [this.played().id(), SealKind.TRUTH, defender, turn, typeof truth === 'number' ? truth : none, salt];
    }

    /** The commitment to the split: the match, the defender, the turn and the money of the left trunk, with a salt */
    private splitPreimage(turn: number, left: unknown, salt: string, defender: number): ReadonlyArray<CommitmentPart> {
        return [this.played().id(), SealKind.SPLIT, defender, turn, typeof left === 'number' ? left : '', salt];
    }

    /** The game and the player of a message naming the turn in progress, in one of the phases it is awaited: null otherwise */
    private actorOf(message: AppMessage<string, TurnKey>, phases: ReadonlyArray<ThreeTaboosPhase | undefined>): { game: ThreeTaboosGameState; player: number } | null {
        const game: ThreeTaboosGameState | null = this.game();
        const player: number | null = this.indexOf(message.from);
        return game !== null && player !== null && phases.includes(game.phase()) && this.isRound(message.payload) && message.payload.turn === game.turn()
            ? { game, player }
            : null;
    }

    /** Reports a move the game refuses */
    private report(message: AppMessage, applied: Applied): Applied {
        if (applied === Applied.ILLEGAL) {
            this.room.reportCheat(message, CheatReason.ILLEGAL_MOVE);
        }
        return applied;
    }

    /** The defender gives its card: the first one counts, its two commitments with it */
    private onCard(message: AppMessage<TTGameSessionType.CARD, CardMessage>): void {
        const { turn, truth, split } = message.payload;
        const applied: Applied = this.applyCard(message);
        this.committed(applied, `${ SealKind.TRUTH }:${ turn }`, message.from, truth);
        this.committed(applied, `${ SealKind.SPLIT }:${ turn }`, message.from, split);
    }

    private applyCard(message: AppMessage<TTGameSessionType.CARD, CardMessage>): Applied {
        const actor = this.actorOf(message, [ThreeTaboosPhase.COMPOSING]);
        const { taboos, truth, split } = message.payload;

        if (actor === null) {
            return Applied.IGNORED;
        }
        if (!isCommitment(truth) || !isCommitment(split)) {
            this.room.reportCheat(message, CheatReason.INVALID_MESSAGE);
            return Applied.ILLEGAL;
        }
        return this.report(message, actor.game.card(actor.player, taboos, this.now));
    }

    /** The attacker acts: a trunk or an amount which is none is reported, as an act of the defender */
    private onAttack(message: Extract<ThreeTaboosMessage, {
        type: TTGameSessionType.OPEN | TTGameSessionType.CLOSE | TTGameSessionType.TAKE | TTGameSessionType.FINISH;
    }>): void {
        const actor = this.actorOf(message, [ThreeTaboosPhase.ATTACK]);

        if (actor === null) {
            return;
        }
        const { game, player } = actor;
        if (message.type === TTGameSessionType.FINISH) {
            this.report(message, game.finish(player, this.now));
            return;
        }

        const { trunk } = message.payload;
        if (!TRUNKS.includes(trunk) || (message.type === TTGameSessionType.TAKE && !isMoney(message.payload.amount, 1, Number.MAX_SAFE_INTEGER))) {
            this.room.reportCheat(message, CheatReason.INVALID_MESSAGE);
            return;
        }
        switch (message.type) {
            case TTGameSessionType.OPEN:
                this.report(message, game.openTrunk(player, trunk, this.now));
                break;
            case TTGameSessionType.CLOSE:
                this.report(message, game.closeTrunk(player, trunk, this.now));
                break;
            case TTGameSessionType.TAKE:
                this.report(message, game.takeFrom(player, trunk, message.payload.amount, this.now));
                break;
        }
    }

    /** The defender reveals the split of its money: one not matching its commitment, or beyond its money, puts it out */
    private async onSplit(message: AppMessage<TTGameSessionType.SPLIT, SplitMessage>): Promise<void> {
        const actor = this.actorOf(message, [ThreeTaboosPhase.SPLITTING]);
        const { turn, left, salt } = message.payload;

        if (actor === null || actor.player !== actor.game.defender()) {
            return;
        }
        const { game, player } = actor;
        if (await this.opened(message, game, player, `${ SealKind.SPLIT }:${ turn }`, salt,
            (revealed: string) => this.splitPreimage(turn, left, revealed, player))) {
            this.report(message, game.split(player, left, this.now));
        }
    }

    /**
     * The defender reveals its true taboo: one not matching its commitment, against the rules, or unbroken while the attack
     * goes on, puts it out
     */
    private async onReveal(message: AppMessage<TTGameSessionType.REVEAL, RevealMessage>): Promise<void> {
        const actor = this.actorOf(message, ATTACK_PHASES);
        const { turn, truth, salt } = message.payload;

        if (actor === null || actor.player !== actor.game.defender()) {
            return;
        }
        const { game, player } = actor;
        if (await this.opened(message, game, player, `${ SealKind.TRUTH }:${ turn }`, salt,
            (revealed: string) => this.truthPreimage(turn, truth, revealed, player))) {
            this.report(message, game.reveal(player, truth));
        }
    }

    /** What a player wrote, shown by every page, is judged as its acts; the chat of the room holds the spectators too */
    private onChatMessage(message: AppMessage): void {
        const text: string | null = this.chat.textOf(message, this.now);
        const player: number | null = this.indexOf(message.from);
        if (text === null) {
            return;
        }
        this._said.update((said: ReadonlyMap<string, string>) => new Map(said).set(message.from, text));
        if (player !== null) {
            this.game()?.say(player, text, this.now);
        }
    }
}
