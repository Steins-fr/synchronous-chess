import { computed, Signal, signal } from '@angular/core';
import { timeSlices } from '@app/helpers/time-slices.helper';
import { Applied } from '@app/modules/commit-reveal/classes/applied';
import { GameRound } from '@app/modules/game-table/classes/match-messages';
import { MatchSession } from '@app/modules/game-table/classes/match-session';
import { SeatedPlayer } from '@app/modules/game-table/classes/table-seats';
import { ExponentialElGamal } from '@app/modules/mental-poker/classes/exponential-elgamal';
import { SecretStore } from '@app/modules/mental-poker/classes/secret-store';
import { StepRunner } from '@app/modules/mental-poker/classes/step-runner';
import { PrivateConversation } from '@app/modules/private-conversations/classes/private-conversation';
import { TranslationScope } from '@app/services/language/enums/translation-scope.enum';
import { scopedKey } from '@app/services/language/scoped-key';
import { ChainClock } from '@app/services/room-manager/classes/room/chain-clock';
import { Room } from '@app/services/room-manager/classes/room/room';
import { marker } from '@jsverse/transloco-keys-manager/marker';
import { merge, Subscription } from 'rxjs';
import { ClosedRoom } from '../rooms/closed-room';
import { DeviceReading } from '../checks/check-room';
import { ContactLedger } from '../contacts/contact-ledger';
import { ContactMove, ContactMoves } from '../contacts/contact-moves';
import { InfectionMoves, MoveFault } from '../contacts/infection-moves';
import { MatchMove, MatchPlayer } from '../contacts/match-player';
import { PlayerEnvelopes } from '../contacts/player-envelopes';
import { SealedEnvelope } from '../contacts/sealed-envelope';
import { Veils } from '../contacts/veils';
import { DrawFault, InfectionDraw } from '../draw/infection-draw';
import { DrawMove, DrawPlayer } from '../draw/draw-player';
import { ContactBoard, ContactInProgress, ContactRequest, isOver } from '../rules/contact-board';
import { InfectionEvent, InfectionGameState, InfectionPhase } from '../rules/infection-game-state';
import { INFECTION_RULES, InfectionRules, InfectionSetup, isSetup } from '../rules/infection-rules';
import { IsolatedRooms, Stay, Unsettled } from '../rules/isolated-rooms';
import { World, worldsOf } from '../rules/worlds';
import {
    IGGameSessionType, INFECTION_TYPES, InfectionDrawMessage, InfectionDrawPayloads, InfectionMessage, InfectionMoveMessage,
    InfectionMovePayloads, InfectionPayloads,
} from './infection-messages';
import { MatchDraw, MatchMoves, PlayedInfectionGame } from './played-infection-game';

const ROOM_TITLE: string = scopedKey(TranslationScope.INFECTION, marker('table.room.talk', undefined, 'infection'));

export interface InfectionSessionOptions {
    /** The rules of the match: the ones of the manga by default */
    readonly rules?: InfectionRules;
    readonly cipher?: ExponentialElGamal;
}

/** The wait of the local player for another one to vouch for its device */
interface Vouching {
    /** The stay it left */
    readonly step: string;
    /** The time of this page it waits from, in milliseconds */
    readonly since: number;
    /** Another player of the room was away meanwhile */
    readonly isAway: boolean;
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
    /** The closed room of the local player, as its page follows it: none in the hall, nor in a room open */
    public readonly myRoom: Signal<ClosedRoom | null> = computed((): ClosedRoom | null => {
        const me: number | null = this.myIndex();
        return me === null ? null : this.played().moves()?.moves.recordOf(me)?.room ?? null;
    });
    /** What the local player saw in the closed rooms it was in, by stay: every page knows it once the match is over only */
    public readonly roomEvents: Signal<ReadonlyMap<number, ReadonlyArray<InfectionEvent>>> = computed((): ReadonlyMap<number, ReadonlyArray<InfectionEvent>> => {
        const moves: InfectionMoves | undefined = this.played().moves()?.moves;
        return new Map((moves?.game.rooms.stays() ?? []).flatMap(({ id }: Stay) => {
            const room: ClosedRoom | null | undefined = moves?.record(id).room;
            return room ? [[id, room.events()] as const] : [];
        }));
    });
    /** The contacts where the local player is: its closed room, or the hall */
    public readonly board: Signal<ContactBoard | null> = computed((): ContactBoard | null => this.myRoom()?.board ?? this.game()?.hall ?? null);
    /**
     * The private conversations of the match, the same on every page: one for each closed room, between its players, open
     * until the room is. A room closed again makes another one, for its players then
     */
    public readonly conversations: Signal<ReadonlyArray<Readonly<PrivateConversation>>> = computed((): ReadonlyArray<Readonly<PrivateConversation>> => {
        const { index, attempt }: PlayedInfectionGame = this.played();
        return (this.game()?.rooms.stays() ?? []).map(({ id, room, players, endedAt }: Stay): Readonly<PrivateConversation> => {
            const members: ReadonlyArray<string> = players.map((player: number) => this.players()[player]);
            return {
                id: `ig-${ index }-${ attempt }-r${ room }-${ id }`, members, open: endedAt === null, passing: true,
                title: { key: ROOM_TITLE, params: { room: room + 1, names: members.join(', ') } },
            };
        });
    });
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
    /** The envelopes its page sent by itself in a closed room, by their nonces */
    private readonly automaticSeals = new Set<string>();
    /** The device of the local player waiting for another one to vouch for it, out of a closed room */
    private vouching?: Vouching;
    /** The end of the time another player has to do so */
    private vouchTimer?: ReturnType<typeof setTimeout>;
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
                IGGameSessionType.PUBLISH, IGGameSessionType.VOUCH, IGGameSessionType.OPEN_STAY, IGGameSessionType.DISCLOSE, IGGameSessionType.OPEN,
            ],
            played: (index: number, attempt: number): PlayedInfectionGame => new PlayedInfectionGame(index, attempt),
        });
        this.cipher = options.cipher ?? new ExponentialElGamal();
    }

    public override destroy(): void {
        super.destroy();
        this.clockSubscription.unsubscribe();
        this.steps.stop();
        clearTimeout(this.vouchTimer);
    }

    /** The first player seated picks the settings of the match */
    public configure(setup: Readonly<InfectionSetup>): void {
        this.matchStart.pick(setup);
        this.room.transmitMessage(IGGameSessionType.SETUP, setup);
    }

    /** The local player asks another one for a contact: one asked by this one meanwhile is accepted */
    public async askContact(player: number): Promise<void> {
        const crossed: ContactRequest | undefined = this.requestOf(player);
        await (crossed === undefined ? this.meet({ type: IGGameSessionType.ASK, payload: { to: player } }) : this.acceptContact(crossed.id));
    }

    public withdrawContact(): void {
        void this.meet({ type: IGGameSessionType.ASK, payload: { to: null } });
    }

    /** @param id the contact another player asks for */
    public refuseContact(id: number): void {
        void this.meet({ type: IGGameSessionType.REFUSE, payload: { contact: id } });
    }

    /**
     * The local player accepts a contact: both pages make it by themselves then. Not while it makes another one: its device
     * changes once that one is made, and it would give the state before it
     */
    public async acceptContact(id: number): Promise<void> {
        const player: MatchPlayer | null = this.matchPlayer();
        const meeting: ContactMoves | null = player?.meeting() ?? null;
        const request: ContactRequest | undefined = this.board()?.requests().find((other: ContactRequest) => other.id === id);
        if (!this.canMove() || player === null || meeting === null || request === undefined || this.isInContact()) {
            return;
        }
        this._sending.set(true);
        const round: GameRound = this.round();
        const seal: SealedEnvelope | undefined = await player.contacts.accept(id, request.from, meeting);
        await this.sendSealed(player, seal && { type: IGGameSessionType.ACCEPT, payload: { contact: id, seal } }, round, meeting.ledger.stay);
    }

    /** The local player uses a vaccine: nobody knows whether it had one */
    public heal(): void {
        void this.meet({ type: IGGameSessionType.HEAL, payload: {} });
    }

    /**
     * The local player enters an isolated room, or goes back to the hall: a closed room it leaves opens again
     *
     * @param room null for the hall
     */
    public enterRoom(room: number | null): void {
        if (this.canMove()) {
            this.move({ type: IGGameSessionType.MOVE, payload: { room } });
        }
    }

    /** The local player closes its isolated room: what its players do and say in it is told to them only */
    public closeRoom(): void {
        const rooms: IsolatedRooms | undefined = this.game()?.rooms;
        const room: number | null = rooms?.places()[this.myIndex() as number] ?? null;
        if (this.canMove() && rooms !== undefined && room !== null) {
            this.move({ type: IGGameSessionType.CLOSE, payload: { players: rooms.playersIn(room) } });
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
            case IGGameSessionType.MOVE:
            case IGGameSessionType.CLOSE:
            case IGGameSessionType.SEALED:
            case IGGameSessionType.PUBLISH:
            case IGGameSessionType.VOUCH:
            case IGGameSessionType.OPEN_STAY:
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
        this.myRoom()?.elapse(this.now);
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

    /** The steps of a contact its page makes by itself in a closed room, sealed as the moves of its player */
    protected override isAutomatic(message: InfectionMessage): boolean {
        return super.isAutomatic(message) || (message.type === IGGameSessionType.SEALED && this.automaticSeals.has(message.payload.seal?.nonce));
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
        const ledger: ContactLedger = ContactLedger.hall(new Veils(this.cipher, draw.list, draw.thresholdKey.key, players), worlds, players);
        const game = new InfectionGameState(this.rules, players, this.setup() as InfectionSetup, this.now);
        const me: number | null = this.myIndex();
        if (player === null || me === null) {
            return { moves: new InfectionMoves(game, ledger, draw, null), player: null };
        }
        const envelopes = new PlayerEnvelopes(player, me);
        const moves = new InfectionMoves(game, ledger, draw, envelopes);
        return { moves, player: new MatchPlayer(moves, player, envelopes) };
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
            if (move.type === IGGameSessionType.SEALED) {
                this.automaticSeals.add(move.payload.seal.nonce);
            }
            this.transmit(move, round);
        }
        await this.openStayInTime(player, round);
    }

    /**
     * Another player of the closed room the local one left vouches for its device: their pages gone, its page opens the stay
     * to everyone once their time is over, longer once one was away. The time of this page counts, since it waits: a page
     * reloaded applies the history first, and may see the vouch of another one then. So does a page cut off from every other
     * player, back since
     */
    private async openStayInTime(player: MatchPlayer | null, round: GameRound): Promise<void> {
        const rooms: IsolatedRooms | undefined = this.game()?.rooms;
        const me: number = this.myIndex() as number;
        const { stay }: Partial<Unsettled> = rooms?.unsettled().get(me) ?? {};
        const step: string = `stay:${ this.played().id() }:${ stay }`;
        clearTimeout(this.vouchTimer);
        if (rooms === undefined || stay === undefined || !rooms.awaitsVouch(me, stay) || this.made.has(step) || this.steps.stopped) {
            return;
        }
        if (this.players().every((name: string) => name === this.room.localPlayer.name || this.awayPlayers().includes(name))) {
            this.vouching = undefined;
            return;
        }
        const { since, isAway: wasAway }: Vouching = this.vouching?.step === step ? this.vouching : { step, since: performance.now(), isAway: false };
        const isAway: boolean = wasAway || rooms.stays()[stay].players.some((other: number) => this.awayPlayers().includes(this.players()[other]));
        this.vouching = { step, since, isAway };
        const left: number = since + (this.rules.vouchTime + (isAway ? this.rules.awayTime : 0)) * 1000 - performance.now();
        if (left > 0) {
            this.vouchTimer = setTimeout(() => void this.steps.run(), left);
            return;
        }
        this.made.add(step);
        const move: MatchMove | undefined = await player?.openStay(stay);
        // Vouched for meanwhile, the room stays secret
        if (move !== undefined && rooms.awaitsVouch(me, stay)) {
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
        return this.board()?.requests().find(({ from, to, askedAt }: ContactRequest) =>
            from === player && to === this.myIndex() && !isOver(askedAt, this.rules.askTime, this.clock.now()));
    }

    /** The local player makes a contact: one whose time is over is void, the chain dropping it with its next message */
    private isInContact(): boolean {
        const contact: ContactInProgress | undefined = this.board()?.contactOf(this.myIndex() as number);
        return contact !== undefined && !isOver(contact.acceptedAt, this.rules.contactTime, this.clock.now());
    }

    /** The part of the local player in the match in progress, none for a spectator */
    private matchPlayer(): MatchPlayer | null {
        return this.played().moves()?.player ?? null;
    }

    /** A move of the local player where it meets the other ones: none in a closed room its page can not follow */
    private async meet(move: ContactMove): Promise<void> {
        const player: MatchPlayer | null = this.matchPlayer();
        if (this.canMove() && player !== null && player.meeting() !== null) {
            this._sending.set(true);
            await this.sendSealed(player, move, this.round());
        }
    }

    /**
     * @param move undefined when the page lost the secrets of its player
     * @param stay the closed room the move was made in, null for the hall
     */
    private async sendSealed(player: MatchPlayer, move: ContactMove | undefined, round: GameRound, stay?: number | null): Promise<void> {
        const sealed: MatchMove | undefined = move && await player.sealed(move, stay);
        if (sealed === undefined) {
            this._sending.set(false);
        } else {
            this.transmit(sealed, round);
        }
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
