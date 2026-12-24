import { computed, Signal, signal } from '@angular/core';
import { timeSlices } from '@app/helpers/time-slices.helper';
import { Applied } from '@app/modules/commit-reveal/classes/applied';
import { GameRound } from '@app/modules/game-table/classes/match-messages';
import { MatchSession } from '@app/modules/game-table/classes/match-session';
import { SeatedPlayer } from '@app/modules/game-table/classes/table-seats';
import { ExponentialElGamal } from '@app/modules/mental-poker/classes/exponential-elgamal';
import { SecretStore } from '@app/modules/mental-poker/classes/secret-store';
import { StepRunner } from '@app/modules/mental-poker/classes/step-runner';
import { ChainClock } from '@app/services/room-manager/classes/room/chain-clock';
import { Room } from '@app/services/room-manager/classes/room/room';
import { merge, Subscription } from 'rxjs';
import { DeviceReading } from '../checks/check-room';
import { ContactLedger } from '../contacts/contact-ledger';
import { InfectionMoves, MoveFault } from '../contacts/infection-moves';
import { MatchMove, MatchPlayer } from '../contacts/match-player';
import { SealedEnvelope } from '../contacts/sealed-envelope';
import { Veils } from '../contacts/veils';
import { DrawFault, InfectionDraw } from '../draw/infection-draw';
import { DrawMove, DrawPlayer } from '../draw/draw-player';
import { ContactInProgress, ContactRequest, isOver } from '../rules/contact-board';
import { InfectionGameState, InfectionPhase } from '../rules/infection-game-state';
import { INFECTION_RULES, InfectionRules, InfectionSetup, isSetup } from '../rules/infection-rules';
import { World, worldsOf } from '../rules/worlds';
import {
    IGGameSessionType, INFECTION_TYPES, InfectionDrawMessage, InfectionDrawPayloads, InfectionMessage, InfectionMoveMessage,
    InfectionMovePayloads, InfectionPayloads,
} from './infection-messages';
import { MatchDraw, MatchMoves, PlayedInfectionGame } from './played-infection-game';

export interface InfectionSessionOptions {
    /** The rules of the match: the ones of the manga by default */
    readonly rules?: InfectionRules;
    readonly cipher?: ExponentialElGamal;
}

/**
 * The Infection Game in a room. The participants take the seats themselves; the first one seated picks the settings, and
 * the match starts once every seated player is ready, 5 at least. The players draw the first infected together, no page
 * reading them, then meet.
 */
export class InfectionSession extends MatchSession<
    typeof INFECTION_TYPES, InfectionPayloads, InfectionRules, InfectionGameState, InfectionSetup, PlayedInfectionGame
> {
    /** The setup of the match, once it started */
    public readonly setup: Signal<Readonly<InfectionSetup> | null> = computed((): Readonly<InfectionSetup> | null => this.played().setup());
    /** The local player plays a match: leaving the page asks to confirm */
    public readonly inMatch: Signal<boolean> = computed((): boolean => this.myIndex() !== null && this.started() && !this.over());
    /** The page lost the secrets of the local player: it can not take part in the match anymore */
    public readonly secretsLost: Signal<boolean> = computed((): boolean => this.played().draw()?.player?.lost() === true);

    /** What the local player read in the check room: none before */
    public readonly reading: Signal<DeviceReading | null> = computed((): DeviceReading | null => this.played().moves()?.player?.reading() ?? null);
    /** The local player may act: ask for a contact, answer one, heal itself */
    public readonly canMove: Signal<boolean> = computed((): boolean =>
        this.myIndex() !== null && this.game()?.phase() === InfectionPhase.PLAYING && !this.sending() && !this.secretsLost());

    /** The time of the chain, by the clock of this page: the match runs on it */
    public readonly clock = new ChainClock();
    // Read as the messages come: a long check of a proof holds the ones after it in the queue
    private readonly clockSubscription: Subscription = merge(...Object.values(IGGameSessionType).map((type: IGGameSessionType) => this.room.messenger(type)))
        .subscribe((message: InfectionMessage) => this.clock.observe(this.room, message));

    private readonly _historyApplied = signal<boolean>(false);
    /** The messages received at first are applied: the match shown is not a moment of its history */
    public readonly isHistoryApplied: Signal<boolean> = this._historyApplied.asReadonly();

    private readonly cipher: ExponentialElGamal;
    private readonly store = new SecretStore<string>('infection', this.room.roomName, this.room.localPlayer.name);
    // The room, as it sends a message of the draw
    private readonly drawRoom: Room<InfectionDrawPayloads> = this.room;
    // The room, as it sends a move of the match
    private readonly moveRoom: Room<InfectionMovePayloads> = this.room;
    private readonly pause: () => Promise<void> = timeSlices();
    /** The steps the local player already made in this page, once each */
    private readonly made = new Set<string>();
    private readonly steps = new StepRunner(() => this.makeSteps(), () => `The match ${ this.played().id() } failed`);

    public constructor(room: Room<InfectionPayloads>, options: InfectionSessionOptions = {}) {
        const rules: InfectionRules = options.rules ?? INFECTION_RULES;
        super(room, {
            rules,
            defaultSetup: { length: rules.defaultLength, victory: rules.defaultVictory, threshold: rules.defaultThreshold },
            types: INFECTION_TYPES,
            messages: Object.values(IGGameSessionType),
            automatic: [
                IGGameSessionType.KEY, IGGameSessionType.DEAL, IGGameSessionType.VERDICT, IGGameSessionType.ROTATE,
                IGGameSessionType.CONCLUDE, IGGameSessionType.CONFIRM, IGGameSessionType.BLIND, IGGameSessionType.SHARE,
                IGGameSessionType.DISCLOSE, IGGameSessionType.OPEN,
            ],
            played: (index: number, attempt: number): PlayedInfectionGame => new PlayedInfectionGame(index, attempt),
        });
        this.cipher = options.cipher ?? new ExponentialElGamal();
    }

    public override destroy(): void {
        super.destroy();
        this.clockSubscription.unsubscribe();
        this.steps.stop();
    }

    /** The first player seated picks the settings of the match */
    public configure(setup: Readonly<InfectionSetup>): void {
        this.matchStart.pick(setup);
        this.room.transmitMessage(IGGameSessionType.SETUP, setup);
    }

    /** The local player asks another one for a contact: one asked by this one meanwhile is accepted */
    public async askContact(player: number): Promise<void> {
        const crossed: ContactRequest | undefined = this.requestOf(player);
        if (crossed !== undefined) {
            await this.acceptContact(crossed.id);
        } else if (this.canMove()) {
            this.move({ type: IGGameSessionType.ASK, payload: { to: player } });
        }
    }

    public withdrawContact(): void {
        if (this.canMove()) {
            this.move({ type: IGGameSessionType.ASK, payload: { to: null } });
        }
    }

    /** @param id the contact another player asks for */
    public refuseContact(id: number): void {
        if (this.canMove()) {
            this.move({ type: IGGameSessionType.REFUSE, payload: { contact: id } });
        }
    }

    /**
     * The local player accepts a contact: both pages make it by themselves then. Not while it makes another one: its device
     * changes once that one is made, and it would give the state before it
     */
    public async acceptContact(id: number): Promise<void> {
        const request: ContactRequest | undefined = this.game()?.hall.requests().find((other: ContactRequest) => other.id === id);
        if (!this.canMove() || request === undefined || this.isInContact()) {
            return;
        }
        this._sending.set(true);
        const round: GameRound = this.round();
        const seal: SealedEnvelope | undefined = await this.played().moves()?.player?.contacts.accept(id, request.from);
        if (seal === undefined) {
            this._sending.set(false);
        } else {
            this.transmit({ type: IGGameSessionType.ACCEPT, payload: { contact: id, seal } }, round);
        }
    }

    /** The local player uses a vaccine: nobody knows whether it had one */
    public heal(): void {
        if (this.canMove()) {
            this.move({ type: IGGameSessionType.HEAL, payload: {} });
        }
    }

    /** The local player enters the check room, a single time in a match: its page reads its device by itself */
    public enterCheck(): void {
        if (this.canMove()) {
            this.move({ type: IGGameSessionType.ENTER, payload: {} });
        }
    }

    public leaveCheck(): void {
        if (this.canMove()) {
            this.move({ type: IGGameSessionType.LEAVE, payload: {} });
        }
    }

    /** The local player agrees to end the match, or changes its mind */
    public agreeToEnd(agreed: boolean): void {
        if (this.canMove()) {
            this.move({ type: IGGameSessionType.FINISH, payload: { agreed, away: this.awayPlayers().map((name: string) => this.players().indexOf(name)) } });
        }
    }

    protected override async apply(message: InfectionMessage): Promise<void> {
        switch (message.type) {
            case IGGameSessionType.SEAT:
                this.tableSeats.onSeat(message);
                break;
            case IGGameSessionType.UNSEAT:
                this.tableSeats.onUnseat(message);
                break;
            case IGGameSessionType.SETUP:
                this.onSetup(message, this.setupOf(message.payload));
                break;
            case IGGameSessionType.READY:
                this.onReady(message);
                break;
            case IGGameSessionType.KEY:
            case IGGameSessionType.DEAL:
            case IGGameSessionType.VERDICT:
            case IGGameSessionType.ROTATE:
                await this.onDraw(message);
                break;
            case IGGameSessionType.ASK:
            case IGGameSessionType.REFUSE:
            case IGGameSessionType.ACCEPT:
            case IGGameSessionType.CONCLUDE:
            case IGGameSessionType.CONFIRM:
            case IGGameSessionType.HEAL:
            case IGGameSessionType.ENTER:
            case IGGameSessionType.BLIND:
            case IGGameSessionType.SHARE:
            case IGGameSessionType.LEAVE:
            case IGGameSessionType.FINISH:
            case IGGameSessionType.DISCLOSE:
            case IGGameSessionType.OPEN:
                await this.onMove(message);
                break;
            case IGGameSessionType.TIMEOUT:
                this.onTimeout(message);
                break;
            case IGGameSessionType.REMATCH:
                this.onRematch(message.from, message.payload.game);
                break;
        }
    }

    protected override elapse(): void {
        this.game()?.elapse(this.now);
    }

    protected override enough(): boolean {
        return this.tableSeats.taken().length >= this.rules.minPlayers;
    }

    protected override openingTime(): number {
        return this.rules.drawTime;
    }

    /** The match starts: its players draw the first infected */
    protected override openPlayed(seated: ReadonlyArray<Readonly<SeatedPlayer>>, setup: Readonly<InfectionSetup>): void {
        const played: PlayedInfectionGame = this.played();
        super.openPlayed(seated, setup);
        const me: number | null = this.myIndex();
        const draw = new InfectionDraw({
            id: played.id(),
            players: seated.length,
            worlds: worldsOf(this.rules, seated.length).length,
            cipher: this.cipher,
            pause: this.pause,
        });
        played.openDraw({ draw, player: me === null ? null : new DrawPlayer(draw, me, this.store) });
    }

    /** The computations of the local player do not hold the messages of the chain */
    protected override act(): Promise<void> {
        this._historyApplied.set(true);
        void this.steps.run();
        return Promise.resolve();
    }

    protected override onPhaseLate(): void {
        // The players late are told by the match
    }

    /** The draw starts again with other secrets */
    protected override onReopened(): void {
        this.played().draw()?.player?.forget();
    }

    /** The secrets of the match over serve no more */
    protected override onCleared(): void {
        this.pastGames().at(-1)?.draw()?.player?.forget();
    }

    /** The settings of a message as the rules offer them, undefined else */
    private setupOf({ length, victory, threshold }: Readonly<InfectionSetup>): Readonly<InfectionSetup> | undefined {
        const setup: Record<keyof InfectionSetup, unknown> = { length, victory, threshold };
        return isSetup(this.rules, setup) ? setup : undefined;
    }

    /**
     * A step of the draw of the first infected. A player not following the protocol loses its seat, and the draw starts
     * again; the last step opens the match, at the time of its block
     */
    private async onDraw(message: InfectionDrawMessage): Promise<void> {
        const played: PlayedInfectionGame = this.played();
        const match: Readonly<MatchDraw> | null = played.draw();
        const player: number | null = this.indexOf(message.from);

        if (match === null || player === null || this.game() !== null || !this.isRound(message.payload)) {
            return;
        }

        const applied: DrawFault | Applied = await match.draw.apply(player, message);
        played.drew();
        if (typeof applied === 'object') {
            this.room.reportCheat(applied.message, applied.reason);
            this.reopen([applied.message.from]);
        } else if (match.draw.done) {
            played.meet(this.meeting(match));
        }
    }

    /** The match opens, its first infected drawn: every device is veiled */
    private meeting({ draw, player }: MatchDraw): MatchMoves {
        const players: number = this.players().length;
        const worlds: ReadonlyArray<World> = worldsOf(this.rules, players);
        const ledger = new ContactLedger(new Veils(this.cipher, draw.list, draw.thresholdKey.key, players), worlds, players);
        const game = new InfectionGameState(this.rules, players, this.setup() as InfectionSetup, this.now);
        const moves = new InfectionMoves(game, ledger, draw);
        const me: number | null = this.myIndex();
        return { moves, player: player === null || me === null ? null : new MatchPlayer(moves, player, me) };
    }

    /** A move of a player of the match in progress: one crossing another one is ignored */
    private async onMove(message: InfectionMoveMessage): Promise<void> {
        const player: number | null = this.indexOf(message.from);
        const moves: InfectionMoves | undefined = this.played().moves()?.moves;

        if (player !== null && moves !== undefined && this.isRound(message.payload)) {
            const faults: ReadonlyArray<MoveFault> = await moves.apply(player, message, this.now);
            faults.forEach(({ message: faulty, reason }: MoveFault) => this.room.reportCheat(faulty, reason));
        }
    }

    /** What the match waits for from the local player */
    private async makeSteps(): Promise<void> {
        const played: PlayedInfectionGame = this.played();
        const draw: Readonly<MatchDraw> | null = played.draw();
        const round: GameRound = this.round();
        const moves: Readonly<MatchMoves> | null = played.moves();
        if (moves === null) {
            await this.makeDraw(draw?.player ?? null, round);
            return;
        }
        const player: MatchPlayer | null = moves.player;
        for (let move = await player?.move(); move; move = await player?.move()) {
            this.transmit(move, round);
        }
    }

    /** A step of the draw, one at a time */
    private async makeDraw(player: DrawPlayer | null, round: GameRound): Promise<void> {
        const step: string = `${ this.played().id() }:${ this.step() }`;
        if (this.made.has(step)) {
            return;
        }
        const move: DrawMove | null | undefined = await player?.move();
        // Made for a step past meanwhile, it is dropped: its proof would not hold for the one in progress
        if (move && step === `${ this.played().id() }:${ this.step() }`) {
            this.made.add(step);
            this.drawRoom.transmitMessage(move.type, { ...move.payload, ...round });
        }
    }

    /** The contact a player asks the local one for, its time not over */
    private requestOf(player: number): ContactRequest | undefined {
        return this.game()?.hall.requests().find(({ from, to, askedAt }: ContactRequest) =>
            from === player && to === this.myIndex() && !isOver(askedAt, this.rules.askTime, this.clock.now()));
    }

    /** The local player makes a contact: one whose time is over is void, the chain dropping it with its next message */
    private isInContact(): boolean {
        const contact: ContactInProgress | undefined = this.game()?.hall.contactOf(this.myIndex() as number);
        return contact !== undefined && !isOver(contact.acceptedAt, this.rules.contactTime, this.clock.now());
    }

    /** Sends a move of the local player: it acts again once the move is in the chain */
    private move(move: MatchMove): void {
        this._sending.set(true);
        this.transmit(move, this.round());
    }

    private transmit({ type, payload }: MatchMove, round: GameRound): void {
        this.moveRoom.transmitMessage(type, { ...payload, ...round });
    }
}
