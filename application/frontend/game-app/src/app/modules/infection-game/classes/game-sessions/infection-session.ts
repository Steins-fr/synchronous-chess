import { computed, InjectionToken, Signal } from '@angular/core';
import { timeSlices } from '@app/helpers/time-slices.helper';
import { Applied } from '@app/modules/commit-reveal/classes/applied';
import { GameRound } from '@app/modules/game-table/classes/match-messages';
import { MatchSession } from '@app/modules/game-table/classes/match-session';
import { SeatedPlayer } from '@app/modules/game-table/classes/table-seats';
import { ExponentialElGamal } from '@app/modules/mental-poker/classes/exponential-elgamal';
import { SecretStore } from '@app/modules/mental-poker/classes/secret-store';
import { StepRunner } from '@app/modules/mental-poker/classes/step-runner';
import { Room } from '@app/services/room-manager/classes/room/room';
import { DrawFault, InfectionDraw } from '../draw/infection-draw';
import { DrawMove, DrawPlayer } from '../draw/draw-player';
import { InfectionGameState } from '../rules/infection-game-state';
import { INFECTION_RULES, InfectionRules, InfectionSetup, isSetup } from '../rules/infection-rules';
import { worldsOf } from '../rules/worlds';
import { IGGameSessionType, INFECTION_TYPES, InfectionDrawMessage, InfectionDrawPayloads, InfectionMessage, InfectionPayloads } from './infection-messages';
import { MatchDraw, PlayedInfectionGame } from './played-infection-game';

export interface InfectionSessionOptions {
    /** The rules of the match: the ones of the manga by default */
    readonly rules?: InfectionRules;
    readonly cipher?: ExponentialElGamal;
}

export const INFECTION_SESSION_OPTIONS = new InjectionToken<InfectionSessionOptions>('INFECTION_SESSION_OPTIONS');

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
    /** The page lost the secrets of the local player: it can not take part in the match anymore */
    public readonly secretsLost: Signal<boolean> = computed((): boolean => this.played().draw()?.player?.lost() === true);

    private readonly cipher: ExponentialElGamal;
    private readonly store = new SecretStore<string>('infection', this.room.roomName, this.room.localPlayer.name);
    // The room, as it sends a message of the draw
    private readonly drawRoom: Room<InfectionDrawPayloads> = this.room;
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
            automatic: [IGGameSessionType.KEY, IGGameSessionType.DEAL, IGGameSessionType.VERDICT, IGGameSessionType.ROTATE],
            played: (index: number, attempt: number): PlayedInfectionGame => new PlayedInfectionGame(index, attempt),
        });
        this.cipher = options.cipher ?? new ExponentialElGamal();
    }

    public override destroy(): void {
        super.destroy();
        this.steps.stop();
    }

    /** The first player seated picks the settings of the match */
    public configure(setup: Readonly<InfectionSetup>): void {
        this.matchStart.pick(setup);
        this.room.transmitMessage(IGGameSessionType.SETUP, setup);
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
            played.start(new InfectionGameState(this.rules, this.players().length, this.setup() as InfectionSetup, this.now));
        }
    }

    /** What the match waits for from the local player, one step at a time */
    private async makeSteps(): Promise<void> {
        const played: PlayedInfectionGame = this.played();
        const match: Readonly<MatchDraw> | null = played.draw();
        const step: string = `${ played.id() }:${ this.step() }`;

        if (this.game() !== null || this.made.has(step)) {
            return;
        }
        const round: GameRound = this.round();
        const move: DrawMove | null | undefined = await match?.player?.move();
        // Made for a step past meanwhile, it is dropped: its proof would not hold for the one in progress
        if (move && step === `${ this.played().id() }:${ this.step() }`) {
            this.made.add(step);
            this.drawRoom.transmitMessage(move.type, { ...move.payload, ...round });
        }
    }
}
