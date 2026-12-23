import { Signal, signal } from '@angular/core';
import { PieceColor } from '../../enums/piece-color.enum';
import SynchronousChessGameSession from './synchronous-chess-game-session';

export default class SynchronousChessLocalGameSession extends SynchronousChessGameSession {

    public myColor: PieceColor = PieceColor.NONE;
    public readonly matchStart: null = null;
    public readonly spectatorNumber: Signal<number> = signal(0).asReadonly();
    public readonly seatsOpen: Signal<boolean> = signal(false).asReadonly();
    public readonly inMatch: Signal<boolean> = signal(false).asReadonly();
    public readonly awayPlayers: Signal<ReadonlyArray<string>> = signal([]).asReadonly();
    public readonly canRematch: Signal<boolean> = signal(false).asReadonly();
    public readonly forfeitClaimable: Signal<boolean> = signal(false).asReadonly();
    public readonly seatsTaken: Signal<number> = signal(0).asReadonly();

    public get playingColor(): PieceColor {
        return PieceColor.NONE;
    }

    public takeSeat(): void {
        // Nothing to do
    }

    public leaveSeat(): void {
        // Nothing to do
    }

    public canRelease(): boolean {
        return false;
    }

    public release(): void {
        // Nothing to do
    }

    public claimForfeit(): void {
        // Nothing to do
    }

    public rematch(): void {
        // Nothing to do
    }

    public move(): void {
        // Nothing to do
    }

    public skip(): void {
        // Nothing to do
    }

    public promote(): void {
        // Nothing to do
    }

    public override destroy(): void {
        // Nothing to do
    }
}
