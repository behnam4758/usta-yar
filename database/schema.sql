CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE tenants (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    business_name VARCHAR(160) NOT NULL,
    owner_name VARCHAR(160),
    phone VARCHAR(32) UNIQUE NOT NULL,
    account_type VARCHAR(24) DEFAULT 'contractor',
    created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE people (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id),
    full_name VARCHAR(160) NOT NULL,
    phone VARCHAR(32),
    person_type VARCHAR(24) NOT NULL,
    specialty VARCHAR(100),
    wage_type VARCHAR(24) DEFAULT 'daily',
    wage_amount BIGINT DEFAULT 0,
    is_active BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE projects (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id),
    title VARCHAR(180) NOT NULL,
    address TEXT,
    is_active BOOLEAN DEFAULT TRUE
);

CREATE TABLE attendance (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id),
    person_id UUID NOT NULL REFERENCES people(id),
    project_id UUID REFERENCES projects(id),
    work_date DATE NOT NULL,
    status VARCHAR(24) NOT NULL,
    check_in TIME,
    check_out TIME,
    created_at TIMESTAMPTZ DEFAULT now(),
    UNIQUE (tenant_id, person_id, work_date)
);

CREATE TABLE overtime (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id),
    person_id UUID NOT NULL REFERENCES people(id),
    work_date DATE NOT NULL,
    minutes INTEGER NOT NULL,
    rate_per_hour BIGINT DEFAULT 0
);

CREATE TABLE payments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id),
    person_id UUID NOT NULL REFERENCES people(id),
    payment_date DATE NOT NULL,
    amount BIGINT NOT NULL,
    payment_type VARCHAR(24) NOT NULL
);

CREATE TABLE subscriptions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id),
    plan_code VARCHAR(32) DEFAULT 'free',
    status VARCHAR(24) DEFAULT 'active',
    starts_at TIMESTAMPTZ,
    ends_at TIMESTAMPTZ
);
