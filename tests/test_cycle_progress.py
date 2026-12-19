"""Cycle progression view on a mobile Chromium profile with synthetic history."""
import datetime

from playwright.sync_api import expect

from test_browser import BrowserHarness, open_result_panel


class CycleProgress(BrowserHarness):
    def new_context(self, **options):
        return super().new_context(**(self.pw.devices['Pixel 7'] | options))

    def test_cycles_default_view_switch_incomplete_and_integrity(self):
        self.page.clock.set_fixed_time(datetime.datetime(2027, 1, 10, 10, tzinfo=datetime.timezone.utc))
        expect(self.page.locator('[data-act=start]')).to_be_visible()
        # Synthetic history:
        # - Mid-cycle start fragment: PUSH B, PULL B (2/4 incomplete)
        # - Cycle 1 (baseline, 7 days): PUSH A..PULL B at 50 kg x 10 x 2 = 4 000 kg
        # - Cycle 2 (crosses year, 9 days): PUSH A..PULL B at 55 kg x 10 x 2 = 4 400 kg (+10%)
        # - Trailing incomplete (2/4): PUSH A, PULL A at 60 kg x 10 x 2
        workouts = [
            ['PUSH B', '2026-12-10', 40],
            ['PULL B', '2026-12-12', 40],
            ['PUSH A', '2026-12-15', 50],
            ['PULL A', '2026-12-17', 50],
            ['PUSH B', '2026-12-19', 50],
            ['PULL B', '2026-12-21', 50],
            ['PUSH A', '2026-12-28', 55],
            ['PULL A', '2026-12-30', 55],
            ['PUSH B', '2027-01-02', 55],
            ['PULL B', '2027-01-05', 55],
            ['PUSH A', '2027-01-07', 60],
            ['PULL A', '2027-01-09', 60],
        ]
        self.page.evaluate("""async workouts=>{
          const j=await import('./model/journal.mjs'),v=await import('./model/v2-plan.mjs'),
                p=await import('./model/performance.mjs'),db=await PushPullDB.open(()=>{});
          const exByType={'PUSH A':'PUSH-A-1','PULL A':'PULL-A-1','PUSH B':'PUSH-B-1','PULL B':'PULL-B-1'};
          try {
            const owner=db.model?.model.ownerId??'synthetic-cycles';
            if(!db.model)await db.prepareModel({backupText:JSON.stringify(db.export()),ownerId:owner});
            const data=structuredClone(db.value);
            data.trainingJournal=j.initialize(owner);
            v.activate(data,'2026-12-01T08:00:00.000Z');
            for(const [type,date,kg] of workouts){
              const s={id:crypto.randomUUID(),date,status:'done',seq:data.sessions.length+1,type};
              data.sessions.push(s);await j.startSession(data,s,date+'T10:00:00.000Z');
              const unitExercises=v.views(data.trainingJournal.model,v.PLAN_ID,type,data);
              const ex=unitExercises.find(e=>e.id===exByType[type]);
              s.skippedExerciseIds=unitExercises.filter(e=>e.id!==ex.id).map(e=>e.id);
              const performance=p.newPerformance(ex);
              const side=performance.rows[0]?.side??null;
              performance.rows=Array.from({length:2},()=>({
                id:crypto.randomUUID(),setId:null,side,groupId:null,round:null,
                segments:[{id:crypto.randomUUID(),kg:String(kg),reps:'10'}]
              }));
              const entry={id:crypto.randomUUID(),sessionId:s.id,exerciseId:ex.id,kg:String(kg),reps:'10',performance,series:p.flatten(performance)};
              j.recordEntry(data,entry);data.entries.push(entry);
            }
            await db.commit(data);
          } finally {db.close();}
        }""", workouts)
        self.page.reload()
        before = self.state()

        # Default view is Cykle
        self.page.locator('[data-tab=settings]').tap()
        self.page.locator('[data-view=weekly]').tap()
        expect(self.page.locator('h1')).to_have_text('Statystyki cykli')
        expect(self.page.locator('[data-stats-view=cycles]')).to_have_attribute('aria-pressed', 'true')
        expect(self.page.locator('[data-stats-view=weekly]')).to_have_attribute('aria-pressed', 'false')

        # Cycle 2 summary (+10% vs Cycle 1, crosses year boundary)
        tiles = self.page.locator('[data-cycle-summary] .stat-tile')
        expect(tiles.locator('strong')).to_have_text(['4\xa0400 kg', '550 kg', '8', '80'])
        expect(tiles.locator('span')).to_have_text(['+10%', '+10%', '0%', '0%'])
        expect(self.page.locator('[data-cycle-summary]')).to_contain_text('28.12.2026 – 05.01.2027')
        expect(self.page.locator('[data-cycle-summary]')).to_contain_text('4/4 treningi')

        # Incomplete cycle presented separately in orange card
        incomplete_card = self.page.locator('.cycle-incomplete')
        expect(incomplete_card).to_be_visible()
        expect(incomplete_card).to_contain_text('Nieukończony cykl')
        expect(incomplete_card).to_contain_text('2/4 treningi')
        expect(incomplete_card).to_contain_text('PUSH A → PULL A')

        # Select baseline Cycle 1 -> no % progress
        chart = self.page.locator('[data-cycle-chart]')
        chart.locator('[data-cycle-point="cycle-1"]').tap()
        expect(self.page.locator('[data-cycle-summary]')).to_contain_text('Cykl bazowy')
        expect(tiles.locator('strong')).to_have_text(['4\xa0000 kg', '500 kg', '8', '80'])

        # Open history drawer: completed cycles and past mid-cycle fragment separated
        self.page.locator('details.weekly-history > summary').tap()
        history = self.page.locator('[data-cycle-history]')
        expect(history.locator('[data-cycle]')).to_have_count(2)
        expect(history.locator('[data-cycle-incomplete]')).to_have_count(1)
        expect(history.locator('[data-cycle-incomplete]')).to_contain_text('Start w środku cyklu')

        # No horizontal overflow on mobile viewport
        self.assertTrue(self.page.evaluate('document.documentElement.scrollWidth <= innerWidth'))

        # Switch to Tygodnie and verify weekly stats remain intact
        self.page.locator('[data-stats-view=weekly]').tap()
        expect(self.page.locator('h1')).to_have_text('Statystyki tygodniowe')
        expect(self.page.locator('[data-weekly-chart]')).to_be_visible()

        # Switch back to Cykle
        self.page.locator('[data-stats-view=cycles]').tap()
        expect(self.page.locator('h1')).to_have_text('Statystyki cykli')

        # Verify zero mutation of source data
        self.assertEqual(self.state(), before)

        # Reuse the two complete cycles with the same one-exercise-per-unit
        # logs, but without the explicit skips used in the positive case.
        self.page.evaluate("""async()=>{
          const db=await PushPullDB.open(()=>{});
          try {
            const data=structuredClone(db.value);
            for(const session of data.sessions)delete session.skippedExerciseIds;
            await db.commit(data);
          } finally {db.close();}
        }""")
        self.page.reload()
        self.page.locator('[data-tab=settings]').tap()
        self.page.locator('[data-view=weekly]').tap()
        summary = self.page.locator('[data-cycle-summary]')
        change = summary.locator('[data-cycle-metric=tonnage] span')
        expect(change).to_have_text('+10% (zakres nieporównywalny)')
        expect(change).to_have_class('weekly-ongoing')
        expect(summary).to_contain_text('Zmiana zapisanej objętości')
        expect(summary).not_to_contain_text('Struktura porównywalna')
        issues = summary.locator('.weekly-issues')
        issues.locator('summary').tap()
        session = issues.locator('[data-stats-session]').filter(has_text='PUSH A · 2026-12-28 · sesja nr 7')
        expect(session.locator('li')).to_have_count(6)
        expect(session).to_contain_text('Plan zapisany przy sesji')
        expect(session).to_contain_text('brak wyniku i jawnego pominięcia')
        expect(session).to_contain_text('pozycja v2-owner-2026-10-22:PUSH-A-4-CHEST-PRESS')
        expect(issues.locator('summary')).to_have_text('Brak wyników zaplanowanych ćwiczeń')
        expect(summary.locator('[data-cycle-metric=tonnagePerSet]')).to_contain_text('8/8 zapisanych serii')
        expect(summary.locator('.cycle-meta')).to_contain_text('Cykl 2 (Brak wyników zaplanowanych ćwiczeń)')
        expect(summary.locator('.cycle-meta')).to_contain_text('Cykl 1 (Brak wyników zaplanowanych ćwiczeń)')

        cycle_chart = self.page.locator('[data-cycle-chart]')
        for mode, value, mark in (
            ('tonnage', '≥ 4\xa0400 kg', 'circle'),
            ('tonnagePerSet', '550 kg', 'circle'),
            ('sets', '≥ 8', 'circle'),
            ('reps', '≥ 80', 'circle'),
        ):
            cycle_chart.locator(f'[data-cycle-mode={mode}]').tap()
            expect(cycle_chart.get_by_role('status')).to_contain_text(value)
            expect(cycle_chart.locator(f'svg {mark}')).to_have_count(2)

        partial_history = self.state()
        self.page.locator('[data-stats-view=weekly]').tap()
        weekly_chart = self.page.locator('[data-weekly-chart]')
        weekly_chart.locator('[data-weekly-mode=progress]').tap()
        weekly_chart.locator('[data-weekly-point="2026-W53"]').tap()
        expect(weekly_chart.locator('svg rect')).to_have_count(0)
        expect(weekly_chart).to_contain_text('Brak porównań procentowych w tym zakresie')
        details = weekly_chart.get_by_role('status')
        expect(details).to_contain_text('Wybrany tydzień (Brak wyników zaplanowanych ćwiczeń)')
        expect(details).to_contain_text('Poprzedni tydzień (Brak wyników zaplanowanych ćwiczeń)')

        for mode, value, key, mark in (
            ('tonnage', '≥ 3\xa0300 kg', 'tonnage', 'circle'),
            ('tonnagePerSet', '550 kg', 'tonnagePerSet', 'circle'),
            ('sets', '≥ 6', 'sets', 'circle'),
            ('reps', '≥ 60', 'reps', 'circle'),
        ):
            weekly_chart.locator(f'[data-weekly-mode={mode}]').tap()
            expect(weekly_chart.locator(f'svg {mark}')).to_have_count(5)
            expect(details).to_contain_text(value)
            expect(self.page.locator(f'[data-weekly-metric={key}] strong')).to_have_text(value)
        expect(details).to_contain_text('Zapisane powtórzenia · zakres niepełny')
        self.assertTrue(self.page.evaluate('document.documentElement.scrollWidth <= innerWidth'))
        self.assertEqual(self.state(), partial_history)



    def test_realistic_six_v2_cycles_through_real_save_path(self):
        self.page.clock.set_fixed_time(datetime.datetime(2026, 12, 19, 10, tzinfo=datetime.timezone.utc))
        expect(self.page.locator('[data-act=start]')).to_be_visible()
        # Activate V2 through the real Plans UI flow
        self.page.locator('[data-tab=settings]').tap()
        self.page.locator('[data-view=plans]').tap()
        self.page.locator('#importedPlanId').select_option('v2-owner-2026-10-22')
        self.page.locator('[data-plan-activate]').tap()
        expect(self.page.locator('[data-current-plan]')).to_be_visible()
        self.page.locator('[data-tab=training]').tap()
        expect(self.page.locator('[data-act=start]')).to_be_visible()

        # Cycle 1: fill all specified exercises through the real UI forms,
        # leaving Brzuch/Łydka unlogged WITHOUT skippedExerciseIds, and leaving
        # PUSH-B-6 / PULL-B-8 at default basis: null (real user flow).
        unit_dates = [
            ('PUSH A', '2026-11-02'),
            ('PULL A', '2026-11-04'),
            ('PUSH B', '2026-11-06'),
            ('PULL B', '2026-11-08'),
        ]
        open_ids = {'PUSH-A-8', 'PULL-A-8', 'PUSH-B-9', 'PULL-B-9'}
        for unit, date in unit_dates:
            self.page.locator(f'[data-type="{unit}"]').tap()
            self.page.locator('#trainingDate').fill(date)
            self.page.locator('[data-act=start]').tap()
            expect(self.page.locator('[data-act=finish]')).to_be_visible()
            # Expand and save every specified exercise card via performanceForm
            card_ids = self.page.locator('[data-expand]').evaluate_all(
                'els => els.map(e => e.dataset.expand)'
            )
            for ex_id in card_ids:
                if ex_id in open_ids:
                    continue
                self.page.locator(f'[data-expand="{ex_id}"]').tap()
                open_result_panel(self.page)
                form = self.page.locator('.expanded .performanceForm')
                # Note: do NOT touch [data-load-basis] — keep real plan defaults
                form.locator('[data-quick=kg]').fill('40')
                form.locator('[data-quick=reps]').fill('10')
                # If exercise has dropsets (PUSH-A-5 / PULL-B-7), fill remaining empty segment fields
                empty_kg = form.locator('[data-field=kg]')
                if empty_kg.count() and any(x.input_value() == '' for x in empty_kg.all()):
                    toggle = form.locator('[data-rich-action=toggle]')
                    if toggle.is_visible() and 'Edytuj' in toggle.inner_text():
                        toggle.tap()
                    for inp in form.locator('[data-field=kg]').all():
                        if inp.input_value() == '':
                            inp.fill('20')
                    for inp in form.locator('[data-field=reps]').all():
                        if inp.input_value() == '':
                            inp.fill('8')
                form.locator('[type=submit]').tap()
                expect(self.page.get_by_text('Wynik zapisany', exact=True)).to_be_visible()
            self.page.locator('[data-act=finish]').tap()
            expect(self.page.locator('[data-act=start]')).to_be_visible()

        # Cycles 2..6: repeat through the real start -> finish path (repeatResults)
        start_day = datetime.date(2026, 11, 10)
        for cycle_idx in range(1, 6):
            for u_idx, (unit, _) in enumerate(unit_dates):
                d = (start_day + datetime.timedelta(days=(cycle_idx - 1) * 7 + u_idx * 2)).isoformat()
                self.page.locator(f'[data-type="{unit}"]').tap()
                self.page.locator('#trainingDate').fill(d)
                self.page.locator('[data-act=start]').tap()
                expect(self.page.locator('[data-act=finish]')).to_be_visible()
                # Slightly bump PUSH-A-1 on Cycle 6 so volume delta is non-zero
                if cycle_idx == 5 and unit == 'PUSH A':
                    self.page.locator('[data-expand="PUSH-A-1"]').tap()
                    open_result_panel(self.page)
                    form = self.page.locator('.expanded .performanceForm')
                    form.locator('[data-quick=kg]').fill('50')
                    form.locator('[type=submit]').tap()
                    expect(self.page.get_by_text('Wynik zapisany', exact=True)).to_be_visible()
                self.page.locator('[data-act=finish]').tap()
                expect(self.page.locator('[data-act=start]')).to_be_visible()

        # Confirm NO skippedExerciseIds were artificially written anywhere
        sessions = self.state()['sessions']
        self.assertEqual(len(sessions), 24)
        self.assertTrue(all(not s.get('skippedExerciseIds') for s in sessions))
        before = self.state()

        # Open Statystyki (default view: Cykle)
        self.page.locator('[data-tab=settings]').tap()
        self.page.locator('[data-view=weekly]').tap()
        expect(self.page.locator('h1')).to_have_text('Statystyki cykli')
        expect(self.page.locator('[data-cycle-summary]')).to_contain_text('Cykl 6')
        expect(self.page.locator('[data-cycle-summary]')).to_contain_text('4/4 treningi')

        # tonnagePerSet MUST be visible and numeric (NOT '—')
        tps = self.page.locator('[data-cycle-metric="tonnagePerSet"] strong').inner_text()
        self.assertNotEqual(tps.strip(), '—')
        self.assertIn('kg', tps)
        self.assertNotIn('≥', tps)
        expect(self.page.locator('[data-cycle-metric=tonnagePerSet]')).to_contain_text(
            'Średnia z serii z policzalnym tonażem'
        )

        # Recorded volume % change is visible with explicit incomparable-scope label
        delta_span = self.page.locator('[data-cycle-metric="tonnage"] span')
        expect(delta_span).to_contain_text('%')
        expect(delta_span).to_contain_text('zakres nieporównywalny')
        expect(delta_span).to_have_class('weekly-ongoing')

        # Issues preserve real convention warnings (PUSH-B-6 / PULL-B-8), NOT Brzuch/Łydka no-results
        issues = self.page.locator('[data-cycle-summary] details.weekly-issues')
        issues.locator('summary').tap()
        issues_text = issues.inner_text()
        self.assertIn('brak zapisanej konwencji ciężaru', issues_text)
        self.assertNotIn('brak zapisanego wyniku', issues_text)
        self.assertNotIn('Brzuch', issues_text)
        self.assertNotIn('Łydka', issues_text)

        # Switch to Tygodnie and confirm tonnagePerSet is also computed from tonnageSets (NOT '—')
        self.page.locator('[data-stats-view=weekly]').tap()
        expect(self.page.locator('h1')).to_have_text('Statystyki tygodniowe')
        weekly_tps = self.page.locator('[data-weekly-metric="tonnagePerSet"] strong').inner_text()
        self.assertNotEqual(weekly_tps.strip(), '—')
        self.assertIn('kg', weekly_tps)
        self.assertTrue(self.page.evaluate('document.documentElement.scrollWidth <= innerWidth'))
        self.assertEqual(self.state(), before)
