"""Cycle progression view on a mobile Chromium profile with synthetic history."""
import datetime

from playwright.sync_api import expect

from test_browser import BrowserHarness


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
