import { INFECTION_RULES, InfectionSetup, isSetup, VictoryRule } from './infection-rules';

describe('InfectionRules', () => {
    const setup: InfectionSetup = { length: 600, victory: VictoryRule.THRESHOLD, threshold: 2 };

    it('should accept the settings the rules offer only', () => {
        expect(isSetup(INFECTION_RULES, setup)).toBe(true);
        expect(isSetup(INFECTION_RULES, { ...setup, length: 1 })).toBe(false);
        expect(isSetup(INFECTION_RULES, { ...setup, victory: 'all' })).toBe(false);
        expect(isSetup(INFECTION_RULES, { ...setup, threshold: '2' })).toBe(false);
    });

    it('should offer its default settings', () => {
        expect(isSetup(INFECTION_RULES, {
            length: INFECTION_RULES.defaultLength, victory: INFECTION_RULES.defaultVictory, threshold: INFECTION_RULES.defaultThreshold,
        })).toBe(true);
    });
});
