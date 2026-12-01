import { describe, expect, it } from 'vitest';
import { parseClaimItHtmlReport } from '../src/modules/insuranceClaim/claimit/ClaimItClient';
import { ClaimItSubmissionService } from '../src/modules/insuranceClaim/claimit/ClaimItSubmissionService';

describe('CLAIM-it HTML import report', () => {
  it('reads SAVED, WARNING and ERROR outcomes and preserves each validation message', () => {
    const html = `
      <html class="cimp-stand-alone-import-report"><body>
        <h1>ClaimIt Import Report</h1>
        <table class='overview'>
          <thead><th>Report Date</th><th colspan="6">Thu 05 Nov 2026 07:00 pm</th></thead>
          <thead><th>Import Mode</th><th colspan="6">IMPORT VALID CLAIMS</th></thead>
          <thead><th>Import Option</th><th colspan="6">IMPORT ALL CLAIMS</th></thead>
          <thead><th>Claim Month</th><th>Passed</th><th>Warning</th><th>Failed</th><th>Total Volume</th><th>Total Cost</th><th>Total Updated Cost Diff</th></thead>
          <tr><td>Oct 2026</td><td>1</td><td>1</td><td>1</td><td>3</td><td>237.50</td><td>3.62</td></tr>
          <tr><td>Totals</td><td>1</td><td>1</td><td>1</td><td>3</td><td>237.50</td><td>3.62</td></tr>
        </table>
        <table id='outcome-rows' class='validation-details'>
          <tr class='SAVED' rel='otrow'>
            <td>1</td><td>32688N</td><td class='outcome'>SAVED</td>
            <td class='cost'>93.62</td><td class='cost init'>90.00</td><td class='cost diff'>3.62</td>
            <td class='details'>-</td><td class='srz'><div><!-- <table><tr><td>nested details</td></tr></table> --></div></td>
          </tr>
          <tr class='WARNING' rel='otrow'>
            <td>2</td><td>33085N</td><td class='outcome'>WARNING</td>
            <td class='cost'>506.06</td><td class='cost init'>-</td><td class='cost diff'>-</td>
            <td class='details'><ol><li class='WARNING'>Cost of claim may be lower due to the Principal GDRG you selected. If you are certain of the Principal GDRG, ignore this warning.</li></ol></td>
            <td class='srz'>-</td>
          </tr>
          <tr class='ERROR' rel='otrow'>
            <td>3</td><td>32693N</td><td class='outcome'>ERROR</td>
            <td class='cost'>-</td><td class='cost init'>0</td><td class='cost diff'>-</td>
            <td class='details'><ol><li class='ERROR'>Service Date for Medicine 1 (2026-09-25) must not be earlier than first day of service (2026-10-25)</li><li class='ERROR'>Service Date for Medicine 2 (2026-09-25) must not be earlier than first day of service (2026-10-25)</li></ol></td>
            <td class='srz'>-</td>
          </tr>
        </table>
      </body></html>`;

    const report = parseClaimItHtmlReport(html);
    expect(report).not.toBeNull();
    expect(report?.passedClaims).toBe(1);
    expect(report?.warnedClaims).toBe(1);
    expect(report?.failedClaims).toBe(1);
    expect(report?.totalCost).toBe(237.5);
    expect(report?.totalVolume).toBe(3);
    expect(report?.totalUpdatedCostDiff).toBe(3.62);
    expect(report?.importMode).toBe('IMPORT VALID CLAIMS');
    expect(report?.importOption).toBe('IMPORT ALL CLAIMS');
    expect(report?.monthSummaries?.[0]).toEqual({ claimMonth: 'Oct 2026', passedClaims: 1, warnedClaims: 1, failedClaims: 1, totalVolume: 3, totalCost: 237.5, updatedCostDiff: 3.62 });
    expect(report?.claims?.map((entry) => entry.claim?.claimID)).toEqual(['32688N', '33085N', '32693N']);

    const warning = report?.claims?.[1]?.claim;
    expect(warning?.outcome).toBe('WARNING');
    expect(warning?.warnings?.[0]?.info).toContain('Cost of claim may be lower');
    expect(warning?.warnings?.[0]?.info).toContain('ignore this warning');
    expect(report?.claims?.[0]?.claim?.diff).toBe('3.62');

    const error = report?.claims?.[2]?.claim;
    expect(error?.outcome).toBe('ERROR');
    expect(error?.errors).toHaveLength(2);
    expect(error?.errors?.[0]?.info).toContain('Service Date for Medicine 1');
  });

  it('builds month totals from batch claim rows when the API omits the HTML overview', () => {
    const service = new ClaimItSubmissionService({} as any);
    const summary = (service as any).summariseCounters({
      claims: [
        { claim: { index: 1, outcome: 'SAVED', cost: '93.62', initCost: '90.00', diff: '3.62' } },
        { claim: { index: 2, outcome: 'WARNING', cost: '506.06' } },
        { claim: { index: 3, outcome: 'ERROR', cost: '-' } },
      ],
    }, [
      { claimID: '32688N', dateOfService: ['2026-10-30'] },
      { claimID: '33085N', dateOfService: ['2026-10-01'] },
      { claimID: '32693N', dateOfService: ['2026-10-25'] },
    ]);

    expect(summary.passedClaims).toBe(1);
    expect(summary.warnedClaims).toBe(1);
    expect(summary.failedClaims).toBe(1);
    expect(summary.totalVolume).toBe(3);
    expect(summary.totalCost).toBe(599.68);
    expect(summary.totalUpdatedCostDiff).toBe(3.62);
    expect(summary.monthSummaries).toEqual([{
      claimMonth: 'Oct 2026',
      passedClaims: 1,
      warnedClaims: 1,
      failedClaims: 1,
      totalVolume: 3,
      totalCost: 599.68,
      updatedCostDiff: 3.62,
    }]);
  });

  it('does not mistake an unrelated HTML page for an import report', () => {
    expect(parseClaimItHtmlReport('<html><body>Server error</body></html>')).toBeNull();
  });
});
