import { CardSuit } from '@app/modules/playing-cards/types/playing-card';

/** The pip of each suit, drawn in a box of 100 by 100 */
export const SUIT_PATHS: Readonly<Record<CardSuit, string>> = {
    [CardSuit.SPADES]: 'M50 2C62 22 98 40 98 62C98 78 86 88 72 88C63 88 56 83 53 76C54 86 58 93 66 98H34C42 93 46 86 47 76C44 83 37 88 28 88C14 88 2 78 2 62C2 40 38 22 50 2Z',
    [CardSuit.HEARTS]: 'M50 96C38 82 2 60 2 32C2 14 15 4 29 4C39 4 46 10 50 18C54 10 61 4 71 4C85 4 98 14 98 32C98 60 62 82 50 96Z',
    [CardSuit.DIAMONDS]: 'M50 2L86 50L50 98L14 50Z',
    [CardSuit.CLUBS]: 'M30 28a20 20 0 1 0 40 0a20 20 0 1 0 -40 0ZM7 58a20 20 0 1 0 40 0a20 20 0 1 0 -40 0ZM53 58a20 20 0 1 0 40 0a20 20 0 1 0 -40 0ZM38 52a12 12 0 1 0 24 0a12 12 0 1 0 -24 0ZM46 60Q45 85 32 98H68Q55 85 54 60Z',
};

export const RED_SUITS: ReadonlySet<CardSuit> = new Set<CardSuit>([CardSuit.HEARTS, CardSuit.DIAMONDS]);
