import fs from 'node:fs';
import path from 'node:path';
import { CATEGORY_IDS, TICKET_REMINDER, type CategoryId } from '@kanaralert/shared';
import { describe, expect, it } from 'vitest';
import {
  getTicketReminderText,
  shouldShowTicketReminderForCategory,
  shouldShowTicketReminderForIncident,
  shouldShowTicketReminderForJourney,
  TICKET_REMINDER_TEXT,
  type TicketReminderPlacement,
} from './ticketReminder';

describe('ticketReminder', () => {
  it('pokazuje przypomnienie wyłącznie dla kategorii ticket_control spośród wszystkich 6 kategorii', () => {
    expect(CATEGORY_IDS).toHaveLength(6);

    const expectedByCategory: Record<CategoryId, boolean> = {
      ticket_control: true,
      breakdown: false,
      delay_detour: false,
      crowding: false,
      vehicle_fault: false,
      danger: false,
    };

    for (const category of CATEGORY_IDS) {
      expect(shouldShowTicketReminderForCategory(category)).toBe(expectedByCategory[category]);
      expect(shouldShowTicketReminderForIncident({ category })).toBe(expectedByCategory[category]);
    }

    expect(shouldShowTicketReminderForCategory(null)).toBe(false);
    expect(shouldShowTicketReminderForCategory(undefined)).toBe(false);
    expect(shouldShowTicketReminderForIncident(null)).toBe(false);
    expect(shouldShowTicketReminderForIncident(undefined)).toBe(false);
  });

  it('pokazuje przypomnienie w szczegółach połączenia dopiero po rozpoczęciu podróży', () => {
    expect(shouldShowTicketReminderForJourney(false)).toBe(false);
    expect(shouldShowTicketReminderForJourney(true)).toBe(true);
  });

  it('używa tej samej wspólnej stałej TICKET_REMINDER we wszystkich trzech miejscach', () => {
    const placements: TicketReminderPlacement[] = [
      'journey_start',
      'report_confirmed',
      'incident_detail',
    ];

    expect(TICKET_REMINDER_TEXT).toBe(TICKET_REMINDER);
    for (const placement of placements) {
      expect(getTicketReminderText(placement)).toBe(TICKET_REMINDER);
    }

    const mobileRoot = path.resolve(__dirname, '../../..');
    const integrationFiles = [
      'src/features/planner/JourneyStartSection.tsx',
      'app/(tabs)/_layout.tsx',
      'src/features/incidents/MapScreenView.tsx',
    ];

    for (const relPath of integrationFiles) {
      const content = fs.readFileSync(path.join(mobileRoot, relPath), 'utf8');
      expect(content).toContain('TicketReminderBanner');
      expect(content).not.toContain('Pamiętaj o ważnym bilecie');
    }

    const bannerSource = fs.readFileSync(path.join(__dirname, 'TicketReminderBanner.tsx'), 'utf8');
    expect(bannerSource).toContain('TICKET_REMINDER_TEXT');
    expect(bannerSource).not.toContain('Pamiętaj o ważnym bilecie');
    expect(bannerSource).not.toContain('numberOfLines');
    expect(bannerSource).not.toContain('Pressable');
    expect(bannerSource).not.toContain('Linking');
  });
});
