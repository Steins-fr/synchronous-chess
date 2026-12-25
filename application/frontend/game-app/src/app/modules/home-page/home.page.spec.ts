import { Component } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { describe, expect, test } from 'vitest';
import { HomePage } from './home.page';

@Component({ template: '' })
class GamePage {}

describe('HomePage', () => {
    async function createPage(): Promise<ComponentFixture<HomePage>> {
        TestBed.configureTestingModule({
            providers: [provideRouter([
                { path: 'synchronous-chess', component: GamePage },
                { path: 'seventeen-poker', component: GamePage },
                { path: 'russian-roulette', component: GamePage },
                { path: 'bid-poker', component: GamePage },
                { path: 'minority-game', component: GamePage },
                { path: 'contraband', component: GamePage },
                { path: 'garden-of-eden', component: GamePage },
                { path: 'fixed-roulette', component: GamePage },
                { path: 'infection-game', component: GamePage },
                { path: 'three-taboos', component: GamePage },
                { path: 'simple-chat', component: GamePage },
            ])],
        });
        const fixture: ComponentFixture<HomePage> = TestBed.createComponent(HomePage);
        await fixture.whenStable();
        return fixture;
    }

    test.each<[string, string, string, string]>([
        ['chess', 'Synchronous chess', 'Play', '/synchronous-chess'],
        ['poker', 'Seventeen poker', 'Play', '/seventeen-poker'],
        ['roulette', 'Russian roulette', 'Play', '/russian-roulette'],
        ['bid-poker', 'Bid poker', 'Play', '/bid-poker'],
        ['minority-game', 'Minority game', 'Play', '/minority-game'],
        ['contraband', 'Contraband', 'Play', '/contraband'],
        ['garden-of-eden', 'Garden of Eden', 'Play', '/garden-of-eden'],
        ['fixed-roulette', 'Fixed roulette', 'Play', '/fixed-roulette'],
        ['infection-game', 'Infection game', 'Play', '/infection-game'],
        ['three-taboos', 'The Three Taboos', 'Play', '/three-taboos'],
        ['chat', 'Chat', 'Chat', '/simple-chat'],
    ])('should present the %s in a card leading to its page', async (game: string, title: string, action: string, path: string) => {
        // Given
        const fixture: ComponentFixture<HomePage> = await createPage();
        const card: HTMLAnchorElement = fixture.nativeElement.querySelector(`#game-card-${ game }`);

        // Then
        expect(card.querySelector('h2')?.textContent).toEqual(title);
        expect(card.querySelector('.game-card-action')?.textContent).toContain(action);
        expect(card.getAttribute('href')).toEqual(path);

        // When
        card.click();
        await fixture.whenStable();

        // Then
        expect(TestBed.inject(Router).url).toEqual(path);
    });
});
