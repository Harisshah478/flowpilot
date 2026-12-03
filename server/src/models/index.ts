import mongoose, { Schema } from 'mongoose';

const { ObjectId, Mixed } = Schema.Types;
const opts = { timestamps: true };
const orgRef = { type: ObjectId, ref: 'Organization', required: true, index: true };

export const ROLES = ['admin', 'manager', 'employee', 'approver', 'auditor'] as const;
export type Role = (typeof ROLES)[number];

// ---------- Organization & access ----------
export const Organization = mongoose.model(
  'Organization',
  new Schema({ name: { type: String, required: true }, settings: { type: Mixed, default: {} } }, opts),
);

export const Department = mongoose.model(
  'Department',
  new Schema({ orgId: orgRef, name: { type: String, required: true }, headUserId: { type: ObjectId, ref: 'User' } }, opts),
);

export const User = mongoose.model(
  'User',
  new Schema(
    {
      orgId: orgRef,
      name: { type: String, required: true },
      email: { type: String, required: true, unique: true, lowercase: true, trim: true },
      passwordHash: { type: String, required: true, select: false },
      role: { type: String, enum: ROLES, default: 'employee' },
      departmentId: { type: ObjectId, ref: 'Department' },
      managerId: { type: ObjectId, ref: 'User' },
      active: { type: Boolean, default: true },
      // bumped on logout / password change / deactivation -> every older token stops working
      tokenVersion: { type: Number, default: 0 },
    },
    opts,
  ),
);

// ---------- Meetings ----------
const actionItemSchema = new Schema({
  text: { type: String, required: true },
  ownerName: String,
  ownerUserId: { type: ObjectId, ref: 'User' },
  dueDate: Date,
  confidence: { type: Number, default: 0.5 },
  uncertain: { type: Boolean, default: false },
  sourceQuote: String,
  status: { type: String, enum: ['proposed', 'confirmed', 'rejected'], default: 'proposed' },
  taskId: { type: ObjectId, ref: 'Task' },
});

export const Meeting = mongoose.model(
  'Meeting',
  new Schema(
    {
      orgId: orgRef,
      title: { type: String, required: true },
      meetingDate: { type: Date, default: Date.now },
      attendees: [{ type: ObjectId, ref: 'User' }],
      projectId: { type: ObjectId, ref: 'Project' },
      recordingPath: String,
      recordingName: String,
      transcript: String,
      transcriptSegments: [{ start: Number, end: Number, text: String, _id: false }],
      language: String,
      summary: String,
      decisions: [{ text: String, confidence: Number, sourceQuote: String }],
      actionItems: [actionItemSchema],
      openQuestions: [String],
      status: { type: String, enum: ['uploaded', 'processing', 'review', 'confirmed', 'failed'], default: 'uploaded' },
      processingError: String,
      aiProvider: String,
      createdBy: { type: ObjectId, ref: 'User' },
      confirmedBy: { type: ObjectId, ref: 'User' },
      confirmedAt: Date,
    },
    opts,
  ),
);

// ---------- Documents ----------
export const DocumentRec = mongoose.model(
  'Document',
  new Schema(
    {
      orgId: orgRef,
      originalName: String,
      mimeType: String,
      storagePath: String,
      size: Number,
      docType: { type: String, default: 'unknown' },
      rawText: String,
      // what the AI proposed (kept for evaluation) vs what a human verified
      extracted: { type: Mixed, default: {} },
      fieldConfidence: { type: Mixed, default: {} },
      verified: { type: Mixed, default: null },
      validationWarnings: [String],
      status: { type: String, enum: ['uploaded', 'processing', 'review', 'verified', 'failed'], default: 'uploaded' },
      processingError: String,
      aiProvider: String,
      projectId: { type: ObjectId, ref: 'Project' },
      taskId: { type: ObjectId, ref: 'Task' },
      workflowInstanceId: { type: ObjectId, ref: 'WorkflowInstance' },
      uploadedBy: { type: ObjectId, ref: 'User' },
      verifiedBy: { type: ObjectId, ref: 'User' },
      verifiedAt: Date,
    },
    opts,
  ),
);

// ---------- Projects ----------
export const Project = mongoose.model(
  'Project',
  new Schema(
    {
      orgId: orgRef,
      name: { type: String, required: true },
      description: String,
      ownerId: { type: ObjectId, ref: 'User' },
      memberIds: [{ type: ObjectId, ref: 'User' }],
      departmentId: { type: ObjectId, ref: 'Department' },
      status: { type: String, enum: ['active', 'on_hold', 'completed', 'archived'], default: 'active' },
      startDate: Date,
      endDate: Date,
      milestones: [{ name: String, dueDate: Date, done: { type: Boolean, default: false } }],
      sourceMeetingId: { type: ObjectId, ref: 'Meeting' },
    },
    opts,
  ),
);

export const TASK_STATUSES = ['todo', 'in_progress', 'blocked', 'done'] as const;

export const Task = mongoose.model(
  'Task',
  new Schema(
    {
      orgId: orgRef,
      projectId: { type: ObjectId, ref: 'Project', index: true },
      parentTaskId: { type: ObjectId, ref: 'Task' },
      title: { type: String, required: true },
      description: String,
      status: { type: String, enum: TASK_STATUSES, default: 'todo' },
      priority: { type: String, enum: ['low', 'medium', 'high', 'urgent'], default: 'medium' },
      assigneeId: { type: ObjectId, ref: 'User' },
      startDate: Date,
      dueDate: Date,
      completedAt: Date,
      dependsOn: [{ type: ObjectId, ref: 'Task' }],
      milestoneId: ObjectId,
      comments: [{ userId: { type: ObjectId, ref: 'User' }, text: String, at: { type: Date, default: Date.now } }],
      // traceability: where did this task come from?
      source: {
        kind: { type: String, enum: ['manual', 'meeting', 'workflow', 'document'], default: 'manual' },
        meetingId: { type: ObjectId, ref: 'Meeting' },
        actionItemId: ObjectId,
        documentId: { type: ObjectId, ref: 'Document' },
        workflowInstanceId: { type: ObjectId, ref: 'WorkflowInstance' },
        nodeId: String,
      },
      documentIds: [{ type: ObjectId, ref: 'Document' }],
      reminderSentAt: Date,
      escalatedAt: Date,
      createdBy: { type: ObjectId, ref: 'User' },
    },
    opts,
  ),
);

// ---------- Workflows ----------
export const WorkflowDefinition = mongoose.model(
  'WorkflowDefinition',
  new Schema(
    {
      orgId: orgRef,
      name: { type: String, required: true },
      description: String,
      trigger: { type: String, enum: ['manual', 'document_verified', 'meeting_confirmed'], default: 'manual' },
      triggerDocType: String,
      draft: { nodes: { type: [Mixed], default: [] }, edges: { type: [Mixed], default: [] } },
      publishedVersionId: { type: ObjectId, ref: 'WorkflowVersion' },
      latestVersion: { type: Number, default: 0 },
      createdBy: { type: ObjectId, ref: 'User' },
    },
    opts,
  ),
);

/** Published versions are immutable; instances always run against the version they started on. */
export const WorkflowVersion = mongoose.model(
  'WorkflowVersion',
  new Schema(
    {
      orgId: orgRef,
      definitionId: { type: ObjectId, ref: 'WorkflowDefinition', required: true },
      version: Number,
      nodes: [Mixed],
      edges: [Mixed],
      publishedBy: { type: ObjectId, ref: 'User' },
    },
    opts,
  ),
);

export const WorkflowInstance = mongoose.model(
  'WorkflowInstance',
  new Schema(
    {
      orgId: orgRef,
      definitionId: { type: ObjectId, ref: 'WorkflowDefinition' },
      versionId: { type: ObjectId, ref: 'WorkflowVersion' },
      version: Number,
      name: String,
      status: { type: String, enum: ['running', 'completed', 'rejected', 'failed', 'cancelled'], default: 'running' },
      context: { type: Mixed, default: {} },
      // active tokens: one per node currently waiting (supports parallel branches)
      tokens: { type: [{ nodeId: String, waitingFor: String, resumeAt: Date, _id: false }], default: [] },
      joinArrivals: { type: Mixed, default: {} },
      projectId: { type: ObjectId, ref: 'Project' },
      documentId: { type: ObjectId, ref: 'Document' },
      meetingId: { type: ObjectId, ref: 'Meeting' },
      startedBy: { type: ObjectId, ref: 'User' },
      completedAt: Date,
      error: String,
    },
    opts,
  ),
);

/** Append-only execution log. Doubles as the workflow audit trail. */
export const WorkflowEvent = mongoose.model(
  'WorkflowEvent',
  new Schema(
    {
      orgId: orgRef,
      instanceId: { type: ObjectId, ref: 'WorkflowInstance', index: true },
      nodeId: String,
      nodeType: String,
      type: String,
      message: String,
      data: Mixed,
      actorId: { type: ObjectId, ref: 'User' },
    },
    { timestamps: { createdAt: true, updatedAt: false } },
  ),
);

export const Approval = mongoose.model(
  'Approval',
  new Schema(
    {
      orgId: orgRef,
      instanceId: { type: ObjectId, ref: 'WorkflowInstance', index: true },
      nodeId: String,
      title: String,
      details: Mixed,
      approverId: { type: ObjectId, ref: 'User' },
      approverRole: String,
      status: { type: String, enum: ['pending', 'approved', 'rejected', 'cancelled'], default: 'pending' },
      comment: String,
      decidedBy: { type: ObjectId, ref: 'User' },
      decidedAt: Date,
      dueAt: Date,
      reminderSentAt: Date,
      escalatedAt: Date,
    },
    opts,
  ),
);

// ---------- Notifications & audit ----------
export const Notification = mongoose.model(
  'Notification',
  new Schema(
    {
      orgId: orgRef,
      userId: { type: ObjectId, ref: 'User', index: true },
      type: String,
      title: String,
      body: String,
      link: String,
      channel: { type: String, enum: ['in_app', 'email'], default: 'in_app' },
      read: { type: Boolean, default: false },
    },
    opts,
  ),
);

export const AuditLog = mongoose.model(
  'AuditLog',
  new Schema(
    {
      orgId: orgRef,
      actorId: { type: ObjectId, ref: 'User' },
      action: String,
      entityType: String,
      entityId: ObjectId,
      details: Mixed,
    },
    { timestamps: { createdAt: true, updatedAt: false } },
  ),
);

// ---- Compound indexes for the hottest queries (orgId alone is already indexed on every collection) ----
Task.schema.index({ orgId: 1, assigneeId: 1, status: 1, dueDate: 1 }); // "My tasks", overdue, workload
Task.schema.index({ orgId: 1, projectId: 1 }); // project board
Task.schema.index({ 'source.workflowInstanceId': 1 }); // workflow -> tasks
Approval.schema.index({ orgId: 1, approverId: 1, status: 1 }); // approval inbox, least-busy approver
Approval.schema.index({ instanceId: 1 });
WorkflowEvent.schema.index({ instanceId: 1, createdAt: 1 }); // run history (append-only log)
WorkflowInstance.schema.index({ orgId: 1, status: 1, createdAt: -1 });
Notification.schema.index({ userId: 1, read: 1, createdAt: -1 });
AuditLog.schema.index({ orgId: 1, createdAt: -1 });
Meeting.schema.index({ orgId: 1, meetingDate: -1 });
DocumentRec.schema.index({ orgId: 1, status: 1, createdAt: -1 });
