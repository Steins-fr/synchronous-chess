import { admitChatMessage, ChatFlood, NO_FLOOD } from '@app/modules/chat-page/components/chat/chat-flood';
import {
    ChatModeration, isChatDecision, isModeratorDecision, isSilenced, moderateChat, NO_MODERATION,
} from '@app/modules/chat-page/components/chat/chat-moderation';
import { isChatText } from '@app/modules/chat-page/components/chat/chat.component';
import { AppMessage } from '@app/services/room-manager/classes/webrtc/messages/room-message';

/**
 * Which messages of the chat count for the taboos: the ones every page shows. It follows the rules of the chat, read on
 * the chain alone from the first message of the room: a message hidden, of a participant muted or writing too much, was
 * read by nobody. The time its author gives is not read: it is the one of its own clock
 */
export class ChatJudge {
    private flood: ChatFlood = NO_FLOOD;
    private moderation: ChatModeration = NO_MODERATION;
    /** The messages shown, by their author and their id: one sent again is shown once */
    private readonly shown = new Set<string>();

    /**
     * The text of a message shown for the first time, null for any other one: the chat reports the invalid ones
     *
     * @param time when the message was ordered, on the chain
     */
    public textOf({ from, payload }: AppMessage, time: number): string | null {
        if (!isChatText(payload) || isSilenced(this.moderation, from, time)) {
            return null;
        }

        const { flood, shown } = admitChatMessage(this.flood, from, time);
        this.flood = flood;
        const key: string = JSON.stringify([from, payload.id]);
        if (!shown || this.shown.has(key)) {
            return null;
        }
        this.shown.add(key);
        return payload.text;
    }

    /**
     * A decision on a participant: the one of the moderator only counts
     *
     * @param sequencer the participant who ordered the decision, the moderator then
     */
    public moderate({ from, payload }: AppMessage, sequencer: string | undefined, time: number): void {
        if (isChatDecision(payload) && isModeratorDecision(from, sequencer, payload)) {
            this.moderation = moderateChat(this.moderation, payload, time).moderation;
        }
    }
}
