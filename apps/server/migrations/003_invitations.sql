-- Sharing creates an invitation; the person becomes a member only after accepting it.
CREATE TABLE document_invitations (
  doc_id      UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role        TEXT NOT NULL CHECK (role IN ('editor','viewer')),
  invited_by  UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (doc_id, user_id)
);
CREATE INDEX document_invitations_user_idx ON document_invitations (user_id);
