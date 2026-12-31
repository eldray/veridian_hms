import { describe, expect, it } from 'vitest';
import { NHISClaimXMLBuilder } from '../src/modules/insuranceClaim/xml/NHISClaimXMLBuilder';

const builder = new NHISClaimXMLBuilder();
const hospital = { nhisFacilityCode: 'FAC-TEST' };

const exportableClaim = (overrides: any = {}) => ({
  claimNumber: 'NHIS-TEST-1001',
  claimCheckCode: '12345',
  typeOfService: 'OPD',
  typeOfAttendance: 'EAE',
  serviceOutcome: 'DISC',
  principalGDRG: 'OPDC06A',
  createdAt: new Date('2026-10-01T10:00:00Z'),
  Patient: {
    nhisNumber: '12345678', surname: 'TEST', otherNames: 'PATIENT',
    dateOfBirth: new Date('1990-01-01T00:00:00Z'), gender: 'male', folderNumber: 'F-001',
  },
  Attendance: { nhisCCC: '12345', dateTime: new Date('2026-10-01T10:00:00Z'), Admission: null },
  items: [
    { itemCategory: 'gdrg', code: 'OPDC06A', description: 'OPD consultation', quantity: 1, clinician: 'LIC-001', gdrgTariff: { gdrgCode: 'OPDC06A' } },
    { itemCategory: 'diagnosis', code: 'J06.9', description: 'Acute upper respiratory infection', quantity: 1, gdrgTariff: { gdrgCode: 'OPDC06A' } },
  ],
  ...overrides,
});

describe('NHIS claim XML itemization safeguards', () => {
  it('rejects a batch when a claim has no items instead of silently exporting an incomplete batch', () => {
    expect(() => builder.buildBatchXml({
      batchNumber: 'BATCH-TEST',
      periodYear: 2026,
      periodMonth: 10,
      claims: [
        { claimNumber: 'NHIS-VALID', items: [{ itemCategory: 'gdrg', code: 'OPD01', description: 'OPD', quantity: 1, lineTotal: 100 }] },
        { claimNumber: 'NHIS-EMPTY', items: [] },
      ],
    }, hospital)).toThrow(/NHIS-EMPTY.*no itemized lines/i);
  });

  it('rejects a batch when claim items were not loaded', () => {
    expect(() => builder.buildBatchXml({
      batchNumber: 'BATCH-TEST',
      periodYear: 2026,
      periodMonth: 10,
      claims: [{ claimNumber: 'NHIS-MISSING' }],
    }, hospital)).toThrow(/NHIS-MISSING.*no itemized lines/i);
  });

  it('rejects single-claim XML when an old claim has no itemized lines', () => {
    expect(() => builder.buildSingleClaimXml({
      claimNumber: 'NHIS-LEGACY',
      items: [],
    }, hospital)).toThrow(/NHIS-LEGACY.*no itemized lines/i);
  });


  it('uses the diagnosis linked to each procedure rather than repeating the first claim diagnosis', () => {
    const xml = builder.buildSingleClaimXml(exportableClaim({
      claimNumber: 'NHIS-LINKED-DIAG',
      principalGDRG: 'ASUR01A',
      typeOfService: 'IPD',
      items: [
        { itemCategory: 'gdrg', code: 'ASUR01A', description: 'Appendicectomy', quantity: 1, clinician: 'LIC-001', gdrgTariff: { gdrgCode: 'ASUR01A' } },
        { itemCategory: 'diagnosis', code: 'J18.9', description: 'Pneumonia', gdrgTariff: { gdrgCode: 'MEDI31A' } },
        { itemCategory: 'diagnosis', code: 'K35.8', description: 'Acute appendicitis', gdrgTariff: { gdrgCode: 'ASUR01A' } },
        { itemCategory: 'procedure', code: 'PRO01', description: 'Appendicectomy', serviceDate: new Date('2026-08-05T10:00:00Z'), gdrgTariff: { gdrgCode: 'ASUR01A' }, diagnosis: { icdCode: 'K35.8', name: 'Acute appendicitis' } },
      ],
    }), hospital);
    const proceduresXml = xml.split('<procedures>')[1]?.split('</procedures>')[0] ?? '';
    expect(proceduresXml).toContain('<diagnosis>Acute appendicitis</diagnosis>');
    expect(proceduresXml).not.toContain('<diagnosis>Pneumonia</diagnosis>');
  });

  it('exports all claims when every claim has itemized lines', () => {
    const xml = builder.buildBatchXml({
      batchNumber: 'BATCH-TEST',
      periodYear: 2026,
      periodMonth: 10,
      claims: [
        exportableClaim({ claimNumber: 'NHIS-1001' }),
        exportableClaim({ claimNumber: 'NHIS-1002' }),
      ],
    }, hospital);
    expect(xml).toContain('<claimid>NHIS-1001</claimid>');
    expect(xml).toContain('<claimid>NHIS-1002</claimid>');
    expect(xml).toContain('Claims 2');
  });
  it('exports the NHIA HIN as memberNo when present, preserving leading zeroes', () => {
    const claim = exportableClaim({
      Patient: { ...exportableClaim().Patient, hinNumber: '0012345678', ghanaCardNumber: 'GHA-123456789-0' },
    });
    const xml = builder.buildSingleClaimXml(claim, hospital);
    expect(xml).toContain('<memberNo>0012345678</memberNo>');
    expect(xml).not.toContain('GHA-123456789-0');
  });

  it('exports a diagnostic claim with INVE specialty and no principal G-DRG', () => {
    const claim = exportableClaim({
      typeOfService: 'DIA', typeOfAttendance: '', principalGDRG: '', mdcCode: 'INVE',
      items: [{ itemCategory: 'investigation', code: 'INVE30E', description: 'Ultrasound', quantity: 1, clinician: 'LIC-001',
        serviceDate: new Date('2026-10-01T11:00:00Z'), gdrgTariff: { gdrgCode: 'INVE30E' } }],
    });
    const xml = builder.buildSingleClaimXml(claim, hospital);
    expect(xml).toContain('<mdcCode>INVE</mdcCode>');
    expect(xml).toContain('<typeOfService>DIA</typeOfService>');
    expect(xml).toContain('<gdrgCode>INVE30E</gdrgCode>');
    expect(xml).not.toContain('<diagnoses>');
  });

  it('exports three-digit INVE G-DRG codes used in the NHIA diagnostic tariff list', () => {
    const claim = exportableClaim({
      typeOfService: 'DIA', typeOfAttendance: '', principalGDRG: '', mdcCode: 'INVE',
      items: [{ itemCategory: 'investigation', code: 'INVE125', description: 'A-scan', quantity: 1, clinician: 'LIC-001',
        serviceDate: new Date('2026-10-01T11:00:00Z') }],
    });
    const xml = builder.buildSingleClaimXml(claim, hospital);
    expect(xml).toContain('<gdrgCode>INVE125</gdrgCode>');
  });

  it('exports investigation lines on outpatient and inpatient claims', () => {
    const investigation = {
      itemCategory: 'investigation', code: 'INVE30E', description: 'Ultrasound', quantity: 1,
      clinician: 'LIC-001', serviceDate: new Date('2026-10-01T11:00:00Z'),
      gdrgTariff: { gdrgCode: 'INVE30E' },
    };
    const outpatientXml = builder.buildSingleClaimXml(exportableClaim({
      items: [...exportableClaim().items, investigation],
    }), hospital);
    expect(outpatientXml).toContain('<typeOfService>OPD</typeOfService>');
    expect(outpatientXml).toContain('<gdrgCode>INVE30E</gdrgCode>');

    const inpatientXml = builder.buildSingleClaimXml(exportableClaim({
      typeOfService: 'IPD',
      mdcCode: 'ASUR',
      principalGDRG: 'ASUR01A',
      Attendance: {
        ...exportableClaim().Attendance,
        Admission: {
          admissionDate: new Date('2026-10-01T08:00:00Z'),
          dischargeDate: new Date('2026-10-03T08:00:00Z'),
        },
      },
      items: [
        { itemCategory: 'gdrg', code: 'ASUR01A', description: 'Surgical admission', quantity: 1, clinician: 'LIC-001', gdrgTariff: { gdrgCode: 'ASUR01A' } },
        { itemCategory: 'diagnosis', code: 'K35.8', description: 'Acute appendicitis', quantity: 1, gdrgTariff: { gdrgCode: 'ASUR01A' } },
        investigation,
      ],
    }), hospital);
    expect(inpatientXml).toContain('<typeOfService>IPD</typeOfService>');
    expect(inpatientXml).toContain('<gdrgCode>INVE30E</gdrgCode>');
  });

  it('blocks export when the NHIS number is invalid', () => {
    const claim = exportableClaim({ Patient: { ...exportableClaim().Patient, nhisNumber: '1234' } });
    expect(() => builder.buildSingleClaimXml(claim, hospital)).toThrow(/NHIS membership number must contain 8 or 10 digits/);
  });

  it('blocks export when the CCC is not exactly five digits', () => {
    expect(() => builder.buildSingleClaimXml(exportableClaim({ claimCheckCode: '1234' }), hospital))
      .toThrow(/Claim Check Code must contain exactly five digits/);
  });

  it('blocks export when a required clinician licence is missing', () => {
    const claim = exportableClaim({ items: exportableClaim().items.map((item: any) => ({ ...item, clinician: '' })) });
    expect(() => builder.buildSingleClaimXml(claim, hospital)).toThrow(/missing physician or prescriber licence/);
  });

  it('uses the assigned attendance provider licence for older claim lines without a copied licence', () => {
    const claim = exportableClaim({
      Attendance: {
        ...exportableClaim().Attendance,
        User_Attendance_providerIdToUser: { licenseNumber: 'LIC-ATT-001' },
      },
      items: exportableClaim().items.map((item: any) => ({ ...item, clinician: '', prescriberNo: '' })),
    });
    const xml = builder.buildSingleClaimXml(claim, hospital);
    expect(xml).toContain('<physicianID>LIC-ATT-001</physicianID>');
  });

  it('exports diagnostic investigations under the INVE specialty without a diagnosis or medicine', () => {
    const xml = builder.buildSingleClaimXml(exportableClaim({
      typeOfService: 'DIA', typeOfAttendance: '', principalGDRG: '', mdcCode: 'INVE',
      items: [{ itemCategory: 'investigation', code: 'INVE30E', description: 'Ultrasound', quantity: 1, clinician: 'LIC-001',
        serviceDate: new Date('2026-10-01T11:00:00Z'), gdrgTariff: { gdrgCode: 'INVE30E' } }],
    }), hospital);
    expect(xml).toContain('<mdcCode>INVE</mdcCode>');
    expect(xml).toMatch(/<investigations>\s*<entry>[\s\S]*?<serviceDate>2026-10-01<\/serviceDate>[\s\S]*?<gdrgCode>INVE30E<\/gdrgCode>[\s\S]*?<\/entry>\s*<\/investigations>/);
    expect(xml).not.toContain('<diagnoses>');
    expect(xml).not.toContain('<medicines>');
  });

  it('uses claim-level member details and excludes route/instructions from the download XML', () => {
    const xml = builder.buildSingleClaimXml(exportableClaim({
      claimCheckCode: '54321',
      metadata: { nhisMemberDetails: {
        surname: 'Updated Surname', otherNames: 'Updated Names', gender: 'female',
        dateOfBirth: '1990-04-05', nhisNumber: '12345678', folderNumber: 'F-UPDATED',
      } },
      items: [
        ...exportableClaim().items,
        { itemCategory: 'medicine', code: 'MED-002', description: 'Amoxicillin', quantity: 2,
          serviceDate: new Date('2026-10-01T12:00:00Z'),
          prescriptionText: 'Dose: 500 mg · Frequency: TDS · Duration: 5 days X Route: oral X Instructions: after meals' },
      ],
    }), hospital);
    expect(xml).toContain('<claimCheckCode>54321</claimCheckCode>');
    expect(xml).toContain('<surname>Updated Surname</surname>');
    expect(xml).toContain('<otherNames>Updated Names</otherNames>');
    expect(xml).toContain('<memberNo>12345678</memberNo>');
    expect(xml).toContain('<hospitalRecNo>F-UPDATED</hospitalRecNo>');
    expect(xml).toContain('<unparsed>Dose: 500 mg Frequency: TDS Duration: 5 days</unparsed>');
    expect(xml).not.toMatch(/Route:|Instructions:/i);
  });

  it('exports an undispensed prescription with a zero dispensed quantity', () => {
    const xml = builder.buildSingleClaimXml(exportableClaim({ items: [
      ...exportableClaim().items,
      { itemCategory: 'medicine', code: 'PARACETA01', quantity: 0, serviceDate: new Date('2026-10-01T10:00:00Z'), prescriptionText: '500mg bd x 3 days', lineTotal: 0, unitPrice: 0 },
    ] }), hospital);
    expect(xml).toContain('<medicineCode>PARACETA01</medicineCode>');
    expect(xml).toContain('<dispensedQty>0</dispensedQty>');
  });

  it('blocks an investigation without its own service date instead of using claim creation date', () => {
    const claim = exportableClaim({
      typeOfService: 'DIA', typeOfAttendance: '', principalGDRG: '', mdcCode: 'INVE',
      items: [{ itemCategory: 'investigation', code: 'INVE52D', clinician: 'LIC-001', gdrgTariff: { gdrgCode: 'INVE52D' } }],
    });
    expect(() => builder.buildSingleClaimXml(claim, hospital)).toThrow(/investigation line 1 has no valid service date/);
  });

  it('blocks a medicine without a dispensing date instead of using claim creation date', () => {
    const claim = exportableClaim({ items: [
      ...exportableClaim().items,
      { itemCategory: 'medicine', code: 'PARACETA01', quantity: 2, prescriptionText: '500mg bd' },
    ] });
    expect(() => builder.buildSingleClaimXml(claim, hospital)).toThrow(/medicine line 1 has no valid dispensing date/);
  });

});

// The shape below is copied from the August 2026 batch this facility submitted, not from the
// specification prose: an admission sends its two endpoints, an outpatient visit reports OPDC,
// every procedure entry names the diagnosis it was done for, and only a claim the desk marked
// unbundled sends <isUnbundled>1</isUnbundled>.
describe('NHIS claim XML follows the batch the facility actually submitted', () => {
  const admissionClaim = {
    claimNumber: 'NHIS-2001',
    claimCheckCode: '12345',
    typeOfService: 'IPD',
    typeOfAttendance: 'EAE',
    serviceOutcome: 'DISC',
    mdcCode: 'ZOOM',
    principalGDRG: 'ZOOM05A',
    createdAt: new Date('2026-08-05T10:00:00Z'),
    Patient: { nhisNumber: '11111111', surname: 'ABRAHAM', otherNames: 'K', dateOfBirth: new Date('1980-02-02'), gender: 'male', folderNumber: '1/2' },
    Attendance: {
      nhisCCC: '12345',
      dateTime: new Date('2026-08-01T10:00:00Z'),
      Admission: { admissionDate: new Date('2026-08-01T10:00:00Z'), dischargeDate: new Date('2026-08-05T10:00:00Z') },
    },
    items: [
      { itemCategory: 'gdrg', code: 'ZOOM05A', description: 'Dressing', quantity: 1, lineTotal: 100, clinician: 'LIC-001', serviceDate: new Date('2026-08-01T10:00:00Z'), gdrgTariff: { gdrgCode: 'ZOOM05A' } },
      { itemCategory: 'diagnosis', code: 'J18.9', description: 'PNEUMONIA', quantity: 1, lineTotal: 0, gdrgTariff: { gdrgCode: 'MEDI31A' } },
      { itemCategory: 'procedure', code: 'ZOOM05A', description: 'Dressing', quantity: 1, lineTotal: 0, serviceDate: new Date('2026-08-02T10:00:00Z'), gdrgTariff: { gdrgCode: 'ZOOM05A' } },
    ],
  };

  it('sends the stay endpoints instead of one date per day in hospital', () => {
    const xml = builder.buildSingleClaimXml(admissionClaim, hospital);
    expect((xml.match(/<date>/g) ?? [])).toHaveLength(2);
    expect(xml).toContain('<date>2026-08-01</date>');
    expect(xml).toContain('<date>2026-08-05</date>');
    expect(xml).not.toContain('<date>2026-08-03</date>');
  });

  it('pairs each procedure entry with the diagnosis it was done for', () => {
    const xml = builder.buildSingleClaimXml(admissionClaim, hospital);
    expect(xml).toMatch(/<procedures>[\s\S]*?<diagnosis>PNEUMONIA<\/diagnosis>[\s\S]*?<\/procedures>/);
  });

  it('keeps an admission under its clinical family and an outpatient visit under OPDC', () => {
    expect(builder.buildSingleClaimXml(admissionClaim, hospital)).toContain('<mdcCode>ZOOM</mdcCode>');
    const outpatient = builder.buildSingleClaimXml({
      ...admissionClaim,
      typeOfService: 'OPD',
      mdcCode: null as any,
      principalGDRG: 'ZOOM02A',
      items: admissionClaim.items.map((item: any) => item.itemCategory === 'gdrg' ? { ...item, code: 'ZOOM02A', gdrgTariff: { gdrgCode: 'ZOOM02A' } } : item),
      Attendance: { ...admissionClaim.Attendance, Admission: null },
    }, hospital);
    expect(outpatient).toContain('<mdcCode>OPDC</mdcCode>');
  });

  it('only sends unbundled when the desk marked the draft that way', () => {
    expect(builder.buildSingleClaimXml(admissionClaim, hospital)).toContain('<isUnbundled>0</isUnbundled>');
    const unbundled = builder.buildSingleClaimXml({ ...admissionClaim, metadata: { isUnbundled: true } }, hospital);
    expect(unbundled).toContain('<isUnbundled>1</isUnbundled>');
  });
});
