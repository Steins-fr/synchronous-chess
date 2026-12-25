/** The money of a bundle of banknotes, in millions */
export const BUNDLE: number = 10;

/** Some money in banknotes */
export interface Money {
    /** Its whole bundles */
    readonly bundles: number;
    /** A few banknotes for the rest */
    readonly loose: boolean;
}

/**
 * The banknotes of an amount, in millions
 *
 * @param bundle the money of a bundle, in millions
 */
export function moneyOf(amount: number, bundle: number = BUNDLE): Money {
    return { bundles: Math.floor(amount / bundle), loose: amount % bundle > 0 };
}
