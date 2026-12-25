// The scopes of the translations: the texts of a game, in src/i18n/<scope>, loaded by the pages showing it only. A route
// writes its scopes as literals (provideTranslocoScope('chess')): the keys manager finds the scopes that way
export enum TranslationScope {
    CHESS = 'chess',
    CHAT = 'chat',
    POKER = 'poker',
    ROULETTE = 'roulette',
    /** The Bid Poker */
    BID = 'bid',
    /** The Minority Game */
    MINORITY = 'minority',
    /** The Contraband */
    CONTRABAND = 'contraband',
    /** The Garden of Eden */
    EDEN = 'eden',
    /** The Fixed Roulette */
    FIXED = 'fixed',
    /** The Infection Game */
    INFECTION = 'infection',
    /** The Three Taboos */
    TABOO = 'taboo',
    /** The names of the playing cards, shared by the card games */
    CARDS = 'cards',
}
