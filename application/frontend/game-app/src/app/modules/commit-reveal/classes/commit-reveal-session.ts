import { signal } from '@angular/core';
import { MatchGameState, MatchRules, MatchSession, MatchSessionConfig } from '@app/modules/game-table/classes/match-session';
import { CheatReason } from '@app/services/room-manager/classes/room/block-room/anti-cheat/cheat-report';
import { Room } from '@app/services/room-manager/classes/room/room';
import { AppMessage } from '@app/services/room-manager/classes/webrtc/messages/room-message';
import { Applied } from './applied';
import { CommitRevealPayloads, CommitRevealTypes, DrawMessage } from './commit-reveal-messages';
import { commitmentOf, CommitmentPart } from './commitment';
import { DrawPhase, DrawStep, FairDraw } from './fair-draw';
import { PlayedCommitRevealGame } from './played-commit-reveal-game';
import { SealedCommitments } from './sealed-commitments';
import { SealedStore } from './sealed-store';

/** The rules every game committing then revealing its moves has */
export interface CommitRevealRules extends MatchRules {
    /** The seconds of each step of the draw of the seed */
    readonly drawTime: number;
}

/** A game the session plays, once its seed is drawn */
export interface CommitRevealGameState extends MatchGameState {
    /** A reveal not matching its commitment: the player counts as withheld */
    refuse(player: number): void;
}

/** What a game gives the session it is built on */
export interface CommitRevealSessionConfig<Types extends CommitRevealTypes, Payloads, Rules, Setup, Played>
    extends MatchSessionConfig<Types, Payloads, Rules, Setup, Played> {
    /** What the sealed values are, the kind of their store in the tab: `votes` for the Minority Game */
    readonly sealKind: string;
}

/**
 * The matches of a room whose players commit to their moves then reveal them (see `MatchSession` for the seats, the start
 * and the timeouts). The players open a game by drawing its seed, each one committing to a random part then revealing it.
 * Then each player seals its moves: it commits to a value kept in its tab, and its page reveals it once the phase calls
 * for it. No participant, the sequencer included, reads a value before its reveal.
 *
 * The game applies each message of the chain in `apply()`, calling `onDraw()` for the ones of the draw.
 *
 * @typeParam Key the round of a sealed value: the question of a vote, the game of a trunk...
 * @typeParam Seal a value the local player committed to, kept in the tab to reveal it
 */
export abstract class CommitRevealSession<
    Types extends CommitRevealTypes,
    Payloads extends CommitRevealPayloads<Types>,
    Rules extends CommitRevealRules,
    Game extends CommitRevealGameState,
    Setup,
    Played extends PlayedCommitRevealGame<Game, Setup, unknown>,
    Key extends string | number,
    Seal,
> extends MatchSession<Types, Payloads, Rules, Game, Setup, Played> {
    /** The values the local player sealed, by round */
    protected readonly _seals = signal<ReadonlyMap<Key, Readonly<Seal>>>(new Map());

    /** The commitments of the game in progress, by round */
    private commitments = new SealedCommitments<Key>();
    private seals?: SealedStore<Seal>;
    private parts?: SealedStore<string>;
    /** What the local player sent in this page, once: a reveal sent again after a reload is ignored by the others */
    private readonly sent = new Set<string>();
    // The room, as it sends a message of the draw
    private readonly drawRoom: Room<Record<Types['draw'], DrawMessage>> = this.room;

    protected constructor(room: Room<Payloads>, protected override readonly config: CommitRevealSessionConfig<Types, Payloads, Rules, Setup, Played>) {
        super(room, config);
    }

    /** The game its seed draws, alike on every page: the last part of the draw was revealed in the message */
    protected abstract drawGame(seed: string, message: AppMessage<Types['draw'], DrawMessage>): Promise<Game>;

    /** The round of the values the phase of the game reveals, none out of a reveal */
    protected abstract revealKey(game: Game): Key | null;

    /** Whether the local player reveals the value of the phase: the players it waits for do, unless the game tells otherwise */
    protected owesReveal(game: Game, me: number): boolean {
        return game.awaited().includes(me);
    }

    /** The local player reveals a value it sealed */
    protected abstract transmitReveal(game: Game, seal: Readonly<Seal>): void;

    /**
     * The local player seals a value: it is kept in the tab before its commitment is sent, a reload reveals it. The game
     * builds the commitment message before the hash, its round included: a timeout applied meanwhile moves to the next one
     *
     * @param commit sends the commitment message
     */
    protected async seal(key: Key, seal: Readonly<Seal>, preimage: ReadonlyArray<CommitmentPart>, commit: (commitment: string) => void): Promise<void> {
        this._sending.set(true);
        this._seals.update((seals: ReadonlyMap<Key, Readonly<Seal>>) => new Map([...seals, [key, seal]]));
        const commitment: string = await commitmentOf(preimage, ':');
        this.sealStore.save(commitment, seal);
        commit(commitment);
    }

    /**
     * A commitment applied to the game: the first one of a player for its round counts, its value restored when the local
     * player sealed it in its tab. A commitment of the local player the game did not take, too late or a second one: its
     * seal is of no use. The one taken, delivered again, keeps its seal
     */
    protected committed(applied: Applied, key: Key, from: string, commitment: string): void {
        if (applied === Applied.APPLIED) {
            this.commitments.record(key, from, commitment);
            this.restore(from, key, commitment);
        } else if (from === this.room.localPlayer.name && this.commitments.get(key, from) !== commitment) {
            this.sealStore.remove(commitment);
        }
    }

    /**
     * Whether a value revealed matches the commitment of its player: else the reveal is reported, and the game refuses
     * it. The value of the local player leaves its tab either way
     *
     * @param game the game the player reveals in
     * @param player the seat of the player revealing
     * @param preimage the commitment to the value revealed, with the salt revealed
     */
    protected async opened(message: AppMessage, game: Game, player: number, key: Key, salt: unknown,
        preimage: (salt: string) => ReadonlyArray<CommitmentPart>): Promise<boolean> {
        const matching: boolean = typeof salt === 'string' && this.commitments.get(key, message.from) === await commitmentOf(preimage(salt), ':');

        this.revealed(message.from, key);
        if (!matching) {
            this.room.reportCheat(message, CheatReason.INVALID_REVEAL);
            game.refuse(player);
        }
        return matching;
    }

    /**
     * The players of the game starting draw its seed: each one commits to its random part, and reveals it once every one
     * committed. The seed draws the game before the next message applies, alike on every page, a page catching up included
     */
    protected async onDraw(message: AppMessage<Types['draw'], DrawMessage>): Promise<void> {
        const { commitment, part } = message.payload;

        if (!this.isRound(message.payload) || !this.started() || this.game() !== null) {
            return;
        }

        const played: Played = this.played();
        const draw: FairDraw = played.draw as FairDraw;
        const step: DrawStep = part === undefined ? draw.commit(message.from, commitment) : await draw.reveal(message.from, part);
        if (step === DrawStep.INVALID) {
            this.room.reportCheat(message, part === undefined ? CheatReason.INVALID_MESSAGE : CheatReason.INVALID_REVEAL);
        }
        played.drew();

        const seed: string | undefined = await draw.seed();
        if (seed !== undefined) {
            // Every part is in the chain: a page reloaded draws the seed again from it
            this.partStore.remove(played.drawContext);
            played.start(await this.drawGame(seed, message));
        }
    }

    protected override openingTime(): number {
        return this.rules.drawTime;
    }

    /** The value of the local player on the phase is withheld: a reload does not need it anymore */
    protected override onPhaseLate(game: Game): void {
        const key: Key | null = this.revealKey(game);
        if (key !== null) {
            this.revealed(this.room.localPlayer.name, key);
        }
    }

    /** The part of the local player of a draw over: a reload does not need it anymore */
    protected override onReopened(): void {
        this.partStore.remove(this.played().drawContext);
    }

    /** The new game has its own commitments and seals */
    protected override onCleared(): void {
        this.commitments = new SealedCommitments<Key>();
        this._seals.set(new Map());
        // No value of the new game is sealed yet: the seals left of a game over in the history of a page reloaded go
        if (this.live) {
            this.sealStore.clear();
        }
    }

    /**
     * What the local player owes the chain once the messages received are applied: its random part of the draw, its
     * commitment then its reveal, and the reveals of the values it sealed. A page reloaded acts from its tab
     */
    protected override async act(): Promise<void> {
        const me: number | null = this.myIndex();
        const played: Played = this.played();
        const draw: FairDraw | null = played.draw;
        const game: Game | null = this.game();

        if (me === null || draw === null) {
            return;
        }
        if (game === null) {
            await this.actOnDraw(draw, me);
            return;
        }
        // The game over live, no value is to reveal: the seal of a commitment lost on its way goes too. Not while the page
        // catches up, a game over of the history before the game in progress
        if (this.live && game.result() !== null) {
            this.sealStore.clear();
        }

        const key: Key | null = this.revealKey(game);
        if (key !== null && this.owesReveal(game, me)) {
            const seal: Readonly<Seal> | undefined = this._seals().get(key);
            const sent: string = `${ played.id() }:${ key }`;
            if (seal !== undefined && !this.sent.has(sent)) {
                this.sent.add(sent);
                this.transmitReveal(game, seal);
            }
        }
    }

    private get sealStore(): SealedStore<Seal> {
        this.seals ??= new SealedStore<Seal>(this.config.sealKind, this.room.roomName, this.room.localPlayer.name);
        return this.seals;
    }

    private get partStore(): SealedStore<string> {
        this.parts ??= new SealedStore<string>('draws', this.room.roomName, this.room.localPlayer.name);
        return this.parts;
    }

    /**
     * The value of a commitment of the local player, kept in the tab: its page was reloaded, or sealed another value
     * meanwhile, the first commitment in the chain counting
     */
    private restore(from: string, key: Key, commitment: string): void {
        const stored: Readonly<Seal> | undefined = from === this.room.localPlayer.name ? this.sealStore.get(commitment) : undefined;

        if (stored !== undefined) {
            this._seals.update((seals: ReadonlyMap<Key, Readonly<Seal>>) => new Map([...seals, [key, stored]]));
        }
    }

    /** A value of the local player revealed in the chain, refused or withheld: a reload does not need it anymore */
    private revealed(from: string, key: Key): void {
        const commitment: string | undefined = this.commitments.get(key, from);
        if (from === this.room.localPlayer.name && commitment !== undefined) {
            this.sealStore.remove(commitment);
        }
    }

    /** The local player commits to its part of the draw, then reveals it: its part kept in the tab */
    private async actOnDraw(draw: FairDraw, me: number): Promise<void> {
        const context: string = this.played().drawContext;
        const waiting: boolean = draw.waitingFor.includes(this.room.localPlayer.name);

        if (waiting && draw.phase === DrawPhase.COMMITTING && !this.sent.has(`draw:${ context }`)) {
            this.sent.add(`draw:${ context }`);
            // A page reloaded before its commitment came back commits to the same part again: the first one counts
            const part: string = this.partStore.get(context) ?? FairDraw.drawPart();
            this.partStore.save(context, part);
            this.drawRoom.transmitMessage(this.config.types.draw, { ...this.round(), commitment: await FairDraw.commitment(context, me, part) });
        } else if (waiting && draw.phase === DrawPhase.REVEALING && !this.sent.has(`part:${ context }`)) {
            const part: string | undefined = this.partStore.get(context);
            if (part !== undefined) {
                this.sent.add(`part:${ context }`);
                this.drawRoom.transmitMessage(this.config.types.draw, { ...this.round(), part });
            }
        }
    }
}
