import { TestHelper } from '@testing/test.helper';
import { describe, expect, test, vi } from 'vitest';
import { Cylinder } from '../cylinder/cylinder';
import { PlayedGame } from './played-game';

describe('PlayedGame', () => {
    test('should start with the cylinder of its players, and drop it once its start is cancelled', () => {
        // Given
        const destroy = vi.fn();
        const cylinder: Cylinder = TestHelper.cast<Cylinder>({ players: ['alice', 'bob'], progress: () => 0, destroy });
        const played = new PlayedGame();
        expect([played.started(), played.unloaded(), played.players()]).toEqual([false, false, [null, null]]);

        // When
        played.start(cylinder);

        // Then
        expect([played.cylinder(), played.started(), played.unloaded(), played.players()]).toEqual([cylinder, true, true, ['alice', 'bob']]);

        // When
        played.cancel();

        // Then
        expect([played.cylinder(), played.started(), played.unloaded(), played.players()]).toEqual([null, false, false, [null, null]]);
        expect(destroy).toHaveBeenCalledOnce();
    });

    test('should cancel nothing before it started', () => {
        // Given
        const played = new PlayedGame();

        // When
        played.cancel();

        // Then
        expect([played.cylinder(), played.started()]).toEqual([null, false]);
    });
});
