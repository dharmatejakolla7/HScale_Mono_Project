'use strict';

const { sql, getPool } = require('../db/pool');

const toDateOnly = (value) => (value instanceof Date ? value.toISOString().slice(0, 10) : null);
const toSqlDate = (value) => (value ? new Date(`${value}T00:00:00Z`) : null);
const toVersion = (rowVer) => Buffer.from(rowVer).toString('hex');
const fromVersion = (hex) => Buffer.from(hex, 'hex');

/**
 * Editable dbo.Patients columns, keyed by form/API field name. Adding a patient field means a column in a
 * migration, an entry here, a rule in patient.service.js and the control in the patient form.
 */
const PATIENT_COLUMNS = {
  prefix: { column: 'Prefix', type: sql.NVarChar(20) },
  firstName: { column: 'FirstName', type: sql.NVarChar(100) },
  middleName: { column: 'MiddleName', type: sql.NVarChar(100) },
  lastName: { column: 'LastName', type: sql.NVarChar(100) },
  suffix: { column: 'Suffix', type: sql.NVarChar(20) },
  dateOfBirth: { column: 'DateOfBirth', type: sql.Date, isDate: true },
  sex: { column: 'Sex', type: sql.NVarChar(10) },
  maritalStatus: { column: 'MaritalStatus', type: sql.NVarChar(20) },
  race: { column: 'Race', type: sql.NVarChar(60) },
  ethnicity: { column: 'Ethnicity', type: sql.NVarChar(60) },
  preferredLanguage: { column: 'PreferredLanguage', type: sql.NVarChar(40) },
  interpreterRequired: { column: 'InterpreterRequired', type: sql.Bit },
  homePhone: { column: 'HomePhone', type: sql.NVarChar(30) },
  mobilePhone: { column: 'MobilePhone', type: sql.NVarChar(30) },
  workPhone: { column: 'WorkPhone', type: sql.NVarChar(30) },
  email: { column: 'Email', type: sql.NVarChar(256) },
  addressLine1: { column: 'AddressLine1', type: sql.NVarChar(200) },
  addressLine2: { column: 'AddressLine2', type: sql.NVarChar(200) },
  city: { column: 'City', type: sql.NVarChar(100) },
  stateProvince: { column: 'StateProvince', type: sql.NVarChar(100) },
  postalCode: { column: 'PostalCode', type: sql.NVarChar(20) },
  country: { column: 'Country', type: sql.NVarChar(100) },
  guarantorName: { column: 'GuarantorName', type: sql.NVarChar(150) },
  guarantorRelationship: { column: 'GuarantorRelationship', type: sql.NVarChar(50) },
  guarantorPhone: { column: 'GuarantorPhone', type: sql.NVarChar(30) },
  guarantorEmail: { column: 'GuarantorEmail', type: sql.NVarChar(256) },
  guarantorAddressLine1: { column: 'GuarantorAddressLine1', type: sql.NVarChar(200) },
  guarantorCity: { column: 'GuarantorCity', type: sql.NVarChar(100) },
  guarantorStateProvince: { column: 'GuarantorStateProvince', type: sql.NVarChar(100) },
  guarantorPostalCode: { column: 'GuarantorPostalCode', type: sql.NVarChar(20) },
  emergencyContactName: { column: 'EmergencyContactName', type: sql.NVarChar(150) },
  emergencyContactRelationship: { column: 'EmergencyContactRelationship', type: sql.NVarChar(50) },
  emergencyContactPhone: { column: 'EmergencyContactPhone', type: sql.NVarChar(30) },
  patientNotes: { column: 'PatientNotes', type: sql.NVarChar(4000) },
};

const scopeInput = (request, hospitalIds) =>
  request.input('Scope', sql.NVarChar(sql.MAX), hospitalIds ? JSON.stringify(hospitalIds) : null);

/** Patients linked to any of `hospitalIds` (null = all), optionally matching `term`. */
async function searchPatients({ term, hospitalIds, hospitalId, limit = 200 }) {
  const pool = await getPool();
  const request = pool.request().input('Term', sql.NVarChar(100), term || null).input('HospitalId', sql.Int, hospitalId ?? null).input('Limit', sql.Int, limit);
  scopeInput(request, hospitalIds);
  const result = await request.query(`
    DECLARE @Hospitals TABLE (HospitalId INT PRIMARY KEY);
    IF @Scope IS NOT NULL INSERT INTO @Hospitals SELECT DISTINCT value FROM OPENJSON(@Scope);
    DECLARE @Like NVARCHAR(110) = CONCAT(N'%', @Term, N'%');

    SELECT TOP (@Limit) p.InternalPatientId, p.PatientId, p.IssuerOfPatientId, p.Prefix, p.FirstName, p.MiddleName,
           p.LastName, p.DateOfBirth, p.Sex, p.MobilePhone, p.HomePhone, p.City, p.StateProvince, p.UpdatedAt,
           (SELECT STRING_AGG(h.HospitalName, N', ') WITHIN GROUP (ORDER BY h.HospitalName)
            FROM dbo.PatientHospitals ph JOIN dbo.Hospitals h ON h.HospitalId = ph.HospitalId
            WHERE ph.InternalPatientId = p.InternalPatientId
              AND (@Scope IS NULL OR ph.HospitalId IN (SELECT HospitalId FROM @Hospitals))) AS Hospitals,
           (SELECT COUNT(*) FROM dbo.PatientDocuments d WHERE d.InternalPatientId = p.InternalPatientId) AS DocumentCount
    FROM dbo.Patients p
    WHERE EXISTS (SELECT 1 FROM dbo.PatientHospitals ph
                  WHERE ph.InternalPatientId = p.InternalPatientId
                    AND (@Scope IS NULL OR ph.HospitalId IN (SELECT HospitalId FROM @Hospitals))
                    AND (@HospitalId IS NULL OR ph.HospitalId = @HospitalId))
      AND (@Term IS NULL
           OR p.PatientId LIKE @Like OR p.LastName LIKE @Like OR p.FirstName LIKE @Like
           OR CONCAT(p.FirstName, N' ', p.LastName) LIKE @Like OR CONCAT(p.LastName, N', ', p.FirstName) LIKE @Like
           OR p.MobilePhone LIKE @Like OR p.HomePhone LIKE @Like OR p.Email LIKE @Like
           OR CONVERT(CHAR(10), p.DateOfBirth, 23) = @Term)
    ORDER BY p.LastName, p.FirstName, p.InternalPatientId;`);
  return result.recordset.map((p) => ({
    id: Number(p.InternalPatientId),
    patientId: p.PatientId,
    issuerOfPatientId: p.IssuerOfPatientId,
    prefix: p.Prefix,
    firstName: p.FirstName,
    middleName: p.MiddleName,
    lastName: p.LastName,
    dateOfBirth: toDateOnly(p.DateOfBirth),
    sex: p.Sex,
    mobilePhone: p.MobilePhone,
    homePhone: p.HomePhone,
    city: p.City,
    stateProvince: p.StateProvince,
    hospitals: p.Hospitals,
    documentCount: p.DocumentCount,
    updatedAt: p.UpdatedAt,
  }));
}

/**
 * Counts for the dashboard over the patients linked to `hospitalIds` (null = all): total, registered today and
 * documents. "Today" is the server's local day, matched against the UTC CreatedAt.
 */
async function patientStats(hospitalIds) {
  const pool = await getPool();
  const request = pool.request();
  scopeInput(request, hospitalIds);
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  request.input('TodayStartUtc', sql.DateTime2(3), start);
  const result = await request.query(`
    DECLARE @Hospitals TABLE (HospitalId INT PRIMARY KEY);
    IF @Scope IS NOT NULL INSERT INTO @Hospitals SELECT DISTINCT value FROM OPENJSON(@Scope);
    WITH Visible AS (
        SELECT p.InternalPatientId, p.CreatedAt
        FROM dbo.Patients p
        WHERE EXISTS (SELECT 1 FROM dbo.PatientHospitals ph
                      WHERE ph.InternalPatientId = p.InternalPatientId
                        AND (@Scope IS NULL OR ph.HospitalId IN (SELECT HospitalId FROM @Hospitals)))
    )
    SELECT (SELECT COUNT(*) FROM Visible) AS Total,
           (SELECT COUNT(*) FROM Visible WHERE CreatedAt >= @TodayStartUtc) AS Today,
           (SELECT COUNT(*) FROM dbo.PatientDocuments d WHERE d.InternalPatientId IN (SELECT InternalPatientId FROM Visible)) AS Documents;`);
  const r = result.recordset[0];
  return { total: r.Total, registeredToday: r.Today, documents: r.Documents };
}

async function getPatient(internalPatientId) {
  const pool = await getPool();
  const columns = Object.values(PATIENT_COLUMNS).map((c) => `p.${c.column}`).join(', ');
  const result = await pool
    .request()
    .input('Id', sql.BigInt, internalPatientId)
    .query(`
      SELECT p.InternalPatientId, p.PatientId, p.IssuerOfPatientId, p.RowVer, p.CreatedAt, p.UpdatedAt,
             p.LASTUPDATEUSERID, COALESCE(upd.DisplayName, p.LASTUPDATEUSER) AS UpdatedByName, ${columns}
      FROM dbo.Patients p
      LEFT JOIN dbo.Users upd ON upd.UserId = p.LASTUPDATEUSERID
      WHERE p.InternalPatientId = @Id;

      SELECT ph.HospitalId, h.HospitalName, h.IssuerOfPatientId, ph.LinkedAt
      FROM dbo.PatientHospitals ph JOIN dbo.Hospitals h ON h.HospitalId = ph.HospitalId
      WHERE ph.InternalPatientId = @Id
      ORDER BY h.HospitalName;`);
  const [rows, links] = result.recordsets;
  const p = rows[0];
  if (!p) return null;
  const fields = {};
  for (const [key, col] of Object.entries(PATIENT_COLUMNS)) fields[key] = col.isDate ? toDateOnly(p[col.column]) : p[col.column];
  return {
    id: Number(p.InternalPatientId),
    patientId: p.PatientId,
    issuerOfPatientId: p.IssuerOfPatientId,
    version: toVersion(p.RowVer),
    fields,
    hospitals: links.map((l) => ({ hospitalId: l.HospitalId, hospitalName: l.HospitalName, issuerOfPatientId: l.IssuerOfPatientId, linkedAt: l.LinkedAt })),
    meta: { createdAt: p.CreatedAt, updatedAt: p.UpdatedAt, updatedBy: p.UpdatedByName },
  };
}

function bind(request, values) {
  return Object.keys(values).map((key) => {
    const col = PATIENT_COLUMNS[key];
    if (!col) throw new Error(`Unknown patient field: ${key}`);
    request.input(`f_${key}`, col.type, col.isDate ? toSqlDate(values[key]) : values[key]);
    return key;
  });
}

/**
 * Registers a patient at a hospital. The PatientId is filled in by the database trigger (issuer + internal id)
 * and the ADT^A04 event written; LASTUPDATEUSERID is the registering user.
 */
async function createPatient(values, issuer, hospitalId, actorId) {
  const pool = await getPool();
  const request = pool.request().input('Issuer', sql.NVarChar(64), issuer).input('HospitalId', sql.Int, hospitalId).input('ActorId', sql.Int, actorId);
  const keys = bind(request, values);
  const result = await request.query(`
    SET XACT_ABORT ON;
    BEGIN TRAN;
    DECLARE @New TABLE (Id BIGINT);
    INSERT INTO dbo.Patients (IssuerOfPatientId, LASTUPDATEUSERID, ${keys.map((k) => PATIENT_COLUMNS[k].column).join(', ')})
    OUTPUT inserted.InternalPatientId INTO @New (Id)
    VALUES (@Issuer, @ActorId, ${keys.map((k) => `@f_${k}`).join(', ')});
    DECLARE @Id BIGINT = (SELECT Id FROM @New);
    INSERT INTO dbo.PatientHospitals (InternalPatientId, HospitalId, LinkedBy)
    SELECT @Id, @HospitalId, @ActorId
    WHERE NOT EXISTS (SELECT 1 FROM dbo.PatientHospitals WHERE InternalPatientId = @Id AND HospitalId = @HospitalId);
    COMMIT;
    SELECT @Id AS Id;`);
  return Number(result.recordset[0].Id);
}

/** Returns the new version, or null if the row changed since `version`. Writes ADT^A08 through the trigger. */
async function updatePatient(internalPatientId, changes, version, actorId) {
  const pool = await getPool();
  const request = pool
    .request()
    .input('Id', sql.BigInt, internalPatientId)
    .input('Version', sql.Binary(8), fromVersion(version))
    .input('ActorId', sql.Int, actorId);
  const keys = bind(request, changes);
  const sets = [...keys.map((k) => `${PATIENT_COLUMNS[k].column} = @f_${k}`), 'UpdatedAt = SYSUTCDATETIME()', 'LASTUPDATEUSERID = @ActorId'];
  const result = await request.query(`
    DECLARE @Result TABLE (RowVer BINARY(8));
    UPDATE dbo.Patients SET ${sets.join(', ')}
    OUTPUT inserted.RowVer INTO @Result (RowVer)
    WHERE InternalPatientId = @Id AND RowVer = @Version;
    SELECT RowVer FROM @Result;`);
  const row = result.recordset[0];
  return row ? toVersion(row.RowVer) : null;
}

/** Records that a patient visited another hospital, so its staff can see them. */
async function linkHospital(internalPatientId, hospitalId, actorId) {
  const pool = await getPool();
  await pool
    .request()
    .input('Id', sql.BigInt, internalPatientId)
    .input('HospitalId', sql.Int, hospitalId)
    .input('ActorId', sql.Int, actorId)
    .query(`
      INSERT INTO dbo.PatientHospitals (InternalPatientId, HospitalId, LinkedBy)
      SELECT @Id, @HospitalId, @ActorId
      WHERE NOT EXISTS (SELECT 1 FROM dbo.PatientHospitals WHERE InternalPatientId = @Id AND HospitalId = @HospitalId);`);
}

/** Runs dbo.usp_Patients_Delete. Returns { result, paths } — the document files the caller should remove. */
async function deletePatient(internalPatientId, version, actorId) {
  const pool = await getPool();
  const { recordsets } = await pool
    .request()
    .input('InternalPatientId', sql.BigInt, internalPatientId)
    .input('Version', sql.Binary(8), fromVersion(version))
    .input('ActorId', sql.Int, actorId)
    .execute('dbo.usp_Patients_Delete');
  return { result: recordsets[0][0].Result, paths: (recordsets[1] || []).map((r) => r.DocumentPath) };
}

/* ---------- Documents ---------- */

const mapDocument = (d) => ({
  id: Number(d.InternalDocumentId),
  patientId: Number(d.InternalPatientId),
  title: d.DocumentTitle,
  type: d.DocumentType,
  fileName: d.OriginalFileName,
  mimeType: d.MimeType,
  sizeBytes: Number(d.FileSizeBytes),
  hospitalId: d.HospitalId,
  hospitalName: d.HospitalName,
  uploadedBy: d.UploadedByName,
  uploadedAt: d.UploadedAt,
  path: d.DocumentPath,
});

async function listDocuments(internalPatientId) {
  const pool = await getPool();
  const result = await pool
    .request()
    .input('Id', sql.BigInt, internalPatientId)
    .query(`
      SELECT d.*, h.HospitalName, u.DisplayName AS UploadedByName
      FROM dbo.PatientDocuments d
      LEFT JOIN dbo.Hospitals h ON h.HospitalId = d.HospitalId
      LEFT JOIN dbo.Users u ON u.UserId = d.UploadedBy
      WHERE d.InternalPatientId = @Id
      ORDER BY d.UploadedAt DESC, d.InternalDocumentId DESC;`);
  return result.recordset.map(mapDocument);
}

async function getDocument(internalDocumentId) {
  const pool = await getPool();
  const result = await pool
    .request()
    .input('Id', sql.BigInt, internalDocumentId)
    .query(`
      SELECT d.*, h.HospitalName, u.DisplayName AS UploadedByName
      FROM dbo.PatientDocuments d
      LEFT JOIN dbo.Hospitals h ON h.HospitalId = d.HospitalId
      LEFT JOIN dbo.Users u ON u.UserId = d.UploadedBy
      WHERE d.InternalDocumentId = @Id;`);
  return result.recordset[0] ? mapDocument(result.recordset[0]) : null;
}

async function addDocument(doc) {
  const pool = await getPool();
  const result = await pool
    .request()
    .input('PatientId', sql.BigInt, doc.patientId)
    .input('Path', sql.NVarChar(400), doc.path)
    .input('Title', sql.NVarChar(200), doc.title)
    .input('Type', sql.NVarChar(50), doc.type)
    .input('FileName', sql.NVarChar(255), doc.fileName)
    .input('Mime', sql.VarChar(100), doc.mimeType)
    .input('Size', sql.BigInt, doc.sizeBytes)
    .input('HospitalId', sql.Int, doc.hospitalId)
    .input('UploadedBy', sql.Int, doc.uploadedBy)
    .query(`
      INSERT INTO dbo.PatientDocuments (InternalPatientId, DocumentPath, DocumentTitle, DocumentType, OriginalFileName, MimeType, FileSizeBytes, HospitalId, UploadedBy)
      OUTPUT inserted.InternalDocumentId
      VALUES (@PatientId, @Path, @Title, @Type, @FileName, @Mime, @Size, @HospitalId, @UploadedBy);`);
  return Number(result.recordset[0].InternalDocumentId);
}

async function deleteDocument(internalDocumentId) {
  const pool = await getPool();
  const result = await pool
    .request()
    .input('Id', sql.BigInt, internalDocumentId)
    .query('DELETE FROM dbo.PatientDocuments OUTPUT deleted.DocumentPath WHERE InternalDocumentId = @Id;');
  return result.recordset[0]?.DocumentPath ?? null;
}

/* ---------- Audit log (dbo.PatientAuditLog) ---------- */

/**
 * Writes one app-recorded event (views and document access; data changes are written by triggers).
 * With `dedupeMinutes`, nothing is written when the same user logged the same event for the patient that recently.
 */
async function addAuditEvent({ patientId, type, userId, hospitalId = null, detail = null, dedupeMinutes = 0 }) {
  const pool = await getPool();
  await pool
    .request()
    .input('Id', sql.BigInt, patientId)
    .input('Type', sql.VarChar(20), type)
    .input('UserId', sql.Int, userId)
    .input('HospitalId', sql.Int, hospitalId)
    .input('Detail', sql.NVarChar(400), detail ? detail.slice(0, 400) : null)
    .input('Dedupe', sql.Int, dedupeMinutes)
    .query(`
      INSERT INTO dbo.PatientAuditLog (InternalPatientId, PatientId, EventType, HospitalId, HospitalName, UserId, UserDisplayName, UserName, Detail)
      SELECT p.InternalPatientId, p.PatientId, @Type, h.HospitalId, h.HospitalName, @UserId, u.DisplayName, u.Username, @Detail
      FROM dbo.Patients p
      LEFT JOIN dbo.Hospitals h ON h.HospitalId = @HospitalId
      LEFT JOIN dbo.Users u ON u.UserId = @UserId
      WHERE p.InternalPatientId = @Id
        AND (@Dedupe = 0 OR NOT EXISTS (
              SELECT 1 FROM dbo.PatientAuditLog a
              WHERE a.InternalPatientId = @Id AND a.EventType = @Type AND a.UserId = @UserId
                AND a.EventAt >= DATEADD(MINUTE, -@Dedupe, SYSUTCDATETIME())));`);
}

/**
 * Who an audit row names: the display name when it has a user id, otherwise the recorded user name as it is
 * (a change made with only LASTUPDATEUSER set, e.g. by an interface).
 */
function auditActorName(a) {
  if (a.UserId !== null && a.UserId !== undefined) return a.UserDisplayName || a.UserName || null;
  return a.UserName || a.UserDisplayName || null;
}

/** The patient's audit trail, oldest first. */
async function listAuditEvents(internalPatientId) {
  const pool = await getPool();
  const result = await pool
    .request()
    .input('Id', sql.BigInt, internalPatientId)
    .query(`
      SELECT AuditId, ChangeSetId, EventType, FieldName, OldValue, NewValue, HospitalId, HospitalName,
             UserId, UserDisplayName, UserName, Detail, EventAt
      FROM dbo.PatientAuditLog
      WHERE InternalPatientId = @Id
      ORDER BY EventAt, AuditId;`);
  return result.recordset.map((a) => ({
    id: Number(a.AuditId),
    changeSetId: a.ChangeSetId,
    type: a.EventType,
    column: a.FieldName,
    oldValue: a.OldValue,
    newValue: a.NewValue,
    hospitalId: a.HospitalId,
    hospitalName: a.HospitalName,
    userId: a.UserId,
    userName: auditActorName(a),
    detail: a.Detail,
    at: a.EventAt,
  }));
}

module.exports = {
  auditActorName,
  PATIENT_COLUMNS,
  patientStats,
  searchPatients,
  getPatient,
  createPatient,
  updatePatient,
  linkHospital,
  deletePatient,
  listDocuments,
  getDocument,
  addDocument,
  deleteDocument,
  addAuditEvent,
  listAuditEvents,
};
