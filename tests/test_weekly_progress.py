"""Weekly view on a mobile Chromium profile with touch and synthetic history."""
import datetime
import os
from pathlib import Path

from playwright.sync_api import expect

from test_browser import BrowserHarness


class WeeklyProgress(BrowserHarness):
    def new_context(self, **options):
        return super().new_context(**(self.pw.devices['Pixel 7'] | options))

    def test_mobile_chart_ranges_dropouts_current_week_and_history_integrity(self):
        self.page.clock.set_fixed_time(datetime.datetime(2026, 12, 10, 10, tzinfo=datetime.timezone.utc))
        # One row here is one workout. Each of its recorded sets has ten
        # repetitions. None of these values come from a user's backup.
        expect(self.page.locator('[data-act=start]')).to_be_visible()
        workouts = [
            ['2026-07-20', 40, 4], ['2026-09-14', 50, 5],
            ['2026-10-12', 62, 10], ['2026-10-13', 10, 1, 'unknown'],
            ['2026-10-19', 80, 10], ['2026-10-26', 100, 8],
            ['2026-11-03', 80, 10], ['2026-11-04', 20, 6, 'extra'],
            ['2026-11-16', 75, 12], ['2026-11-23', 70, 16],
            ['2026-11-30', 70, 10], ['2026-12-03', 58, 10],
            ['2026-12-07', 90, 8], ['2026-12-09', 90, 8],
        ]
        self.page.evaluate("""async workouts=>{
          const j=await import('./model/journal.mjs'),v=await import('./model/v2-plan.mjs'),
                p=await import('./model/performance.mjs'),db=await PushPullDB.open(()=>{});
          try {
            const owner=db.model?.model.ownerId??'synthetic-weekly';
            if(!db.model)await db.prepareModel({backupText:JSON.stringify(db.export()),ownerId:owner});
            const data=structuredClone(db.value);
            data.trainingJournal=j.initialize(owner);
            v.activate(data,'2026-07-20T08:00:00.000Z');
            for(const [date,kg,count,kind] of workouts){
              const s={id:crypto.randomUUID(),date,status:'done',seq:data.sessions.length+1,type:'PUSH A'};
              data.sessions.push(s);await j.startSession(data,s,date+'T10:00:00.000Z');
              const ex=v.views(data.trainingJournal.model,v.PLAN_ID,s.type,data).find(e=>e.id===(kind==='unknown'?'PUSH-A-8':'PUSH-A-1'));
              const performance=p.newPerformance(ex);
              if(kind==='extra'){
                performance.conventionExplicit=true;
                performance.loadConvention.basis='bodyweight-extra';
              }
              performance.rows=Array.from({length:count},()=>({
                id:crypto.randomUUID(),setId:null,side:null,groupId:null,round:null,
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
        self.page.locator('[data-tab=settings]').tap()
        self.page.locator('[data-view=weekly]').tap()
        expect(self.page.locator('h1')).to_have_text('Statystyki tygodniowe')
        chart = self.page.locator('[data-weekly-chart]')
        history = self.page.locator('[data-weekly-history]')
        tiles = self.page.locator('.weekly-summary .stat-tile')
        expect(tiles.locator('strong')).to_have_text(['12\xa0800 kg', '640 kg', '20', '200'])
        expect(tiles.locator('span')).to_have_text(['+14,3%', '−8,6%', '+25%', '+25%'])
        expect(history.locator('[data-week]')).to_have_count(8)
        expect(history.locator('[data-week]').first).to_have_attribute('data-week', '2026-W49')
        expect(history.locator('[data-week="2026-W46"]')).to_contain_text('Brak treningów')
        expect(history.locator('[data-week="2026-W45"]')).to_contain_text('9\xa0200 kg')
        expect(history.locator('[data-week="2026-W42"]')).to_contain_text('≥ 6\xa0200 kg')
        issue = history.locator('[data-week="2026-W42"] details')
        issue.locator('summary').tap()
        expect(issue).to_contain_text('Brzuch')
        expect(issue).to_contain_text('brak zapisanej konwencji ciężaru')
        expect(chart.locator('svg circle')).to_have_count(6)
        expect(chart.locator('svg .weekly-line')).to_have_count(4)

        current = self.page.locator('.weekly-current')
        expect(current).to_contain_text('14\xa0400 kg')
        expect(current).to_contain_text('2 treningi · 16 serii')
        expect(current.locator('progress')).to_have_attribute('aria-valuetext', '112,5%')
        expect(current.locator('progress')).to_have_attribute('value', '100')
        expect(history.locator('[data-week="2026-W50"]')).to_have_count(0)
        expect(chart.locator('[data-weekly-point="2026-W50"]')).to_have_count(0)
        self.assertTrue(self.page.evaluate('document.documentElement.scrollWidth <= innerWidth'))
        self.capture('01-tonaz')

        chart.locator('[data-weekly-mode=progress]').tap()
        expect(chart.locator('svg .weekly-zero')).to_have_count(1)
        expect(chart.locator('svg rect.weekly-up')).to_have_count(3)
        expect(chart.locator('svg rect.weekly-neutral')).to_have_count(1)
        expect(chart.locator('svg rect.weekly-down')).to_have_count(1)
        chart.locator('[data-weekly-point="2026-W46"]').tap()
        expect(chart.get_by_role('status')).to_contain_text('−100%')
        expect(chart.get_by_role('status')).to_contain_text('Brak treningów')
        self.capture('02-progres')

        self.page.evaluate('window.weeklyScreen = document.querySelector(".weekly-page")')
        history.locator('[data-weekly-more=more]').tap()
        expect(history.locator('[data-week]')).to_have_count(16)
        expect(chart.locator('[data-weekly-point]')).to_have_count(16)
        expect(chart.locator('[data-weekly-mode=progress]')).to_have_attribute('aria-pressed', 'true')
        history.locator('[data-weekly-more=more]').tap()
        expect(history.locator('[data-week]')).to_have_count(20)
        expect(history.locator('[data-week]').last).to_have_attribute('data-week', '2026-W30')
        expect(history.locator('[data-weekly-more=more]')).to_have_count(0)
        self.capture('04-historia')
        history.locator('[data-weekly-more=collapse]').tap()
        expect(chart.locator('[data-weekly-point]')).to_have_count(8)
        expect(chart.locator('[data-weekly-mode=progress]')).to_have_attribute('aria-pressed', 'true')
        self.assertTrue(self.page.evaluate('window.weeklyScreen === document.querySelector(".weekly-page")'))

        for size, count in [('4', 4), ('12', 12), ('Infinity', 20), ('8', 8)]:
            history.locator(f'[data-weekly-range="{size}"]').tap()
            expect(chart.locator('[data-weekly-point]')).to_have_count(count)
            expect(history.locator('[data-week]')).to_have_count(count)
        chart.locator('[data-weekly-mode=tonnagePerSet]').tap()
        chart.locator('[data-weekly-point="2026-W49"]').tap()
        expect(chart.get_by_role('status')).to_contain_text('640 kg')
        expect(chart.get_by_role('status')).to_contain_text('−8,6%')
        self.capture('03-na-serie')
        self.assertEqual(self.state(), before)
        self.page.reload()
        self.assertEqual(self.state(), before)

    def capture(self, name):
        destination = os.environ.get('PUSHPULL_WEEKLY_SCREENSHOTS')
        if destination:
            self.page.evaluate('window.scrollTo(0,0)')
            if name == '04-historia':
                self.page.evaluate('window.scrollTo(0,document.documentElement.scrollHeight)')
            elif name != '01-tonaz':
                self.page.locator('.weekly-chart').evaluate('(e)=>e.scrollIntoView({block:"start"})')
            self.page.screenshot(path=Path(destination)/(name+'.png'))
