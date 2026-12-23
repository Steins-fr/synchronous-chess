/** The money of a bundle of banknotes, in millions */
const BUNDLE: number = 10;

/** Some money in banknotes */
export interface Money {
    /** Its whole bundles, of 10 million */
    readonly bundles: number;
    /** A few banknotes for the rest */
    readonly loose: boolean;
}

/** The banknotes of an amount, in millions */
export function moneyOf(amount: number): Money {
    return { bundles: Math.floor(amount / BUNDLE), loose: amount % BUNDLE > 0 };
}
