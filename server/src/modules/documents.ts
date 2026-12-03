import fs from 'node:fs';
import { Router } from 'express';
import { z } from 'zod';
import { DocumentRec, Meeting, WorkflowDefinition } from '../models/index.js';
import { asyncH, audit, HttpError, oid, requireAuth, tenant } from '../lib/http.js';
import { docUpload, mimeFor } from '../lib/upload.js';
import { queue, triggerDocumentWorkflows } from '../jobs/index.js';
import { validateDocument } from '../ai/rules.js';
import { runtime } from '../engine/runtime.js';

export const documentsRouter = Router();
documentsRouter.use(requireAuth);

documentsRouter.get(
  '/',
  asyncH(async (req, res) => {
    const filter: Record<string, unknown> = tenant(req);
    if (req.query.status) filter.status = String(req.query.status);
    if (req.query.projectId) filter.projectId = oid(req.query.projectId);
    const docs = await DocumentRec.find(filter).select('-rawText').sort({ createdAt: -1 }).limit(Math.min(Number(req.query.limit) || 200, 500)).populate('uploadedBy', 'name').populate('projectId', 'name').lean();
    res.json(docs);
  }),
);

documentsRouter.post(
  '/',
  docUpload.array('files', 10) as any,
  asyncH(async (req, res) => {
    const files = (req.files as Express.Multer.File[]) || [];
    if (!files.length) throw new HttpError(400, 'Choose a PDF, image or .txt file (max 25 MB)');
    const projectId = req.body.projectId ? oid(req.body.projectId) : undefined;
    const taskId = req.body.taskId ? oid(req.body.taskId) : undefined;
    const docs: any[] = [];
    for (const f of files) {
      const doc = await DocumentRec.create({
        orgId: req.auth.orgId,
        originalName: f.originalname,
        mimeType: mimeFor(f.originalname, f.mimetype),
        storagePath: f.path,
        size: f.size,
        projectId,
        taskId,
        uploadedBy: req.auth.userId,
      });
      await audit(req, 'document.uploaded', 'Document', doc._id, { name: f.originalname });
      queue.add('document.process', { documentId: String(doc._id) });
      docs.push(doc);
    }
    res.status(201).json(docs);
  }),
);

documentsRouter.get(
  '/:id',
  asyncH(async (req, res) => {
    const doc = await DocumentRec.findOne(tenant(req, { _id: oid(req.params.id) }))
      .populate('uploadedBy', 'name')
      .populate('verifiedBy', 'name')
      .populate('projectId', 'name')
      .lean();
    if (!doc) throw new HttpError(404, 'Document not found');
    res.json(doc);
  }),
);

/** Streams the original file, after checking it belongs to the caller's organization. */
documentsRouter.get(
  '/:id/file',
  asyncH(async (req, res) => {
    const doc = await DocumentRec.findOne(tenant(req, { _id: oid(req.params.id) }));
    if (!doc?.storagePath || !fs.existsSync(doc.storagePath)) throw new HttpError(404, 'File not found');
    res.setHeader('Content-Type', doc.mimeType || 'application/octet-stream');
    res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(doc.originalName || 'file')}"`);
    fs.createReadStream(doc.storagePath).pipe(res);
  }),
);

documentsRouter.post(
  '/:id/reprocess',
  asyncH(async (req, res) => {
    const doc = await DocumentRec.findOne(tenant(req, { _id: oid(req.params.id) }));
    if (!doc) throw new HttpError(404, 'Document not found');
    if (doc.status === 'verified') throw new HttpError(409, 'Already verified');
    queue.add('document.process', { documentId: String(doc._id) });
    res.json({ ok: true });
  }),
);

const lineItem = z.object({
  description: z.string(),
  quantity: z.coerce.number().optional().nullable(),
  unitPrice: z.coerce.number().optional().nullable(),
  amount: z.coerce.number().optional().nullable(),
});

const fieldsSchema = z.object({
  supplierName: z.string().optional().nullable(),
  documentNumber: z.string().optional().nullable(),
  documentDate: z.string().optional().nullable(),
  validUntil: z.string().optional().nullable(),
  currency: z.string().optional().nullable(),
  subtotal: z.coerce.number().optional().nullable(),
  taxAmount: z.coerce.number().optional().nullable(),
  totalAmount: z.coerce.number().optional().nullable(),
  ntn: z.string().optional().nullable(),
  buyerName: z.string().optional().nullable(),
  lineItems: z.array(lineItem).default([]),
});

const clean = (o: Record<string, any>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== '' && v !== undefined));

/** Re-run checks on the reviewer's edits without saving (live feedback in the UI). */
documentsRouter.post(
  '/:id/check',
  asyncH(async (req, res) => {
    const fields = fieldsSchema.parse(req.body.fields || {});
    res.json({ warnings: validateDocument({ ...clean(fields), lineItems: fields.lineItems.map(clean) } as any) });
  }),
);

/**
 * Human verification: stores the corrected values next to the AI values (useful
 * as evaluation data), then optionally starts the matching workflow.
 */
documentsRouter.post(
  '/:id/verify',
  asyncH(async (req, res) => {
    const body = z
      .object({
        docType: z.string().optional(),
        fields: fieldsSchema,
        projectId: z.string().optional().nullable(),
        startWorkflowId: z.string().optional().nullable(),
        autoTrigger: z.boolean().default(true),
      })
      .parse(req.body);
    const doc = await DocumentRec.findOne(tenant(req, { _id: oid(req.params.id) }));
    if (!doc) throw new HttpError(404, 'Document not found');
    if (doc.status === 'verified') throw new HttpError(409, 'Already verified');
    const verified = { ...clean(body.fields), lineItems: body.fields.lineItems.map(clean) };
    doc.verified = verified;
    if (body.docType) doc.docType = body.docType;
    if (body.projectId) doc.projectId = oid(body.projectId);
    doc.validationWarnings = validateDocument(verified as any);
    doc.status = 'verified';
    doc.verifiedBy = req.auth.userId as any;
    doc.verifiedAt = new Date();
    await doc.save();

    // Field-level diff between AI output and human correction (feeds the accuracy report)
    const ai = (doc.extracted || {}) as Record<string, unknown>;
    const corrected = Object.keys(verified).filter((k) => k !== 'lineItems' && JSON.stringify(ai[k]) !== JSON.stringify((verified as any)[k]));
    await audit(req, 'document.verified', 'Document', doc._id, { correctedFields: corrected });

    let instances: any[] = [];
    if (body.startWorkflowId) {
      const def = await WorkflowDefinition.findOne(tenant(req, { _id: oid(body.startWorkflowId) }));
      if (!def) throw new HttpError(404, 'Workflow not found');
      const meeting = doc.projectId ? await Meeting.findOne(tenant(req, { projectId: doc.projectId })).select('_id') : null;
      const inst = await runtime.start({
        orgId: req.auth.orgId,
        definition: def,
        startedBy: req.auth.userId,
        documentId: doc._id,
        projectId: doc.projectId,
        meetingId: meeting?._id,
        name: `${def.name}: ${(verified as any).supplierName || doc.originalName}`,
        context: { document: verified, docType: doc.docType, projectId: doc.projectId ? String(doc.projectId) : undefined },
      });
      if (inst) {
        doc.workflowInstanceId = inst._id;
        await doc.save();
        instances = [inst];
      }
    } else if (body.autoTrigger) {
      instances = await triggerDocumentWorkflows(doc, req.auth.userId);
    }
    res.json({ document: doc, workflowInstances: instances, correctedFields: corrected });
  }),
);

documentsRouter.patch(
  '/:id',
  asyncH(async (req, res) => {
    const body = z.object({ projectId: z.string().nullable().optional(), taskId: z.string().nullable().optional() }).parse(req.body);
    const doc = await DocumentRec.findOne(tenant(req, { _id: oid(req.params.id) }));
    if (!doc) throw new HttpError(404, 'Document not found');
    if (body.projectId !== undefined) doc.projectId = body.projectId ? oid(body.projectId) : (undefined as any);
    if (body.taskId !== undefined) doc.taskId = body.taskId ? oid(body.taskId) : (undefined as any);
    await doc.save();
    await audit(req, 'document.linked', 'Document', doc._id, body);
    res.json(doc);
  }),
);
