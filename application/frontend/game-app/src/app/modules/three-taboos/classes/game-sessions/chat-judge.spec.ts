import { ChatModerationAction, MuteMinutes } from '@app/modules/chat-page/components/chat/chat-moderation';
import { ChatMessengerType } from '@app/modules/chat-page/components/chat/chat.component';
import { AppMessage } from '@app/services/room-manager/classes/webrtc/messages/room-message';
import { ChatJudge } from './chat-judge';
import { beforeEach, describe, expect, test } from 'vitest';

const MINUTE: number = 60_000;

describe('ChatJudge', () => {
    let judge: ChatJudge;
    let count: number;

    const message = (from: string, text: unknown, id: string = `m${ count++ }`): AppMessage =>
        ({ from, type: ChatMessengerType.CHAT_MESSAGE, payload: { id, text, at: 1000 } });
    const decision = (from: string, payload: unknown): AppMessage => ({ from, type: ChatMessengerType.MODERATION, payload });

    beforeEach(() => {
        judge = new ChatJudge();
        count = 0;
    });

    test('should give the text of a message once, sent again or not', () => {
        // Given
        const sent: AppMessage = message('alice', 'Give me the gold', 'same');

        // When - Then
        expect(judge.textOf(sent, 0)).toEqual('Give me the gold');
        expect(judge.textOf(sent, 100)).toBeNull();
        // The id of another author is another message
        expect(judge.textOf(message('bob', 'No', 'same'), 200)).toEqual('No');
    });

    test('should give no text of a message the chat refuses', () => {
        expect([message('alice', ' '), message('alice', 42), message('alice', 'See gold.com'), { ...message('alice', 'Hi'), payload: null }]
            .map((refused: AppMessage) => judge.textOf(refused, 0))).toEqual([null, null, null, null]);
    });

    test('should count no message over the rate of the chat, until it falls back', () => {
        // Given
        const times: ReadonlyArray<number> = Array.from({ length: 9 }, (_, index: number) => index * 100);

        // When
        const texts: ReadonlyArray<string | null> = times.map((time: number) => judge.textOf(message('alice', 'gold'), time));

        // Then
        expect(texts).toEqual([...Array.from({ length: 8 }, () => 'gold'), null]);
        // One hidden is sent again once the rate fell back: it shows then
        const again: AppMessage = message('alice', 'gold', 'm8');
        expect(judge.textOf(again, 800)).toBeNull();
        expect(judge.textOf(again, MINUTE)).toEqual('gold');
    });

    test('should count no message of a participant muted by the moderator, until its mute ends', () => {
        // When
        judge.moderate(decision('alice', { action: ChatModerationAction.MUTE, target: 'bob', minutes: MuteMinutes.SHORT }), 'alice', 0);

        // Then
        expect(judge.textOf(message('bob', 'gold'), MINUTE)).toBeNull();
        expect(judge.textOf(message('alice', 'gold'), MINUTE)).toEqual('gold');
        expect(judge.textOf(message('bob', 'gold'), 5 * MINUTE)).toEqual('gold');
    });

    test('should ignore a decision of another participant, or which is none', () => {
        // When
        judge.moderate(decision('alice', { action: ChatModerationAction.REMOVE, target: 'bob' }), 'eve', 0);
        judge.moderate(decision('alice', { action: 'shout', target: 'bob' }), 'alice', 0);

        // Then
        expect(judge.textOf(message('bob', 'gold'), 0)).toEqual('gold');
    });
});
