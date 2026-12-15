CREATE TABLE users (
  id INT NOT NULL,
  username VARCHAR(50) NOT NULL,
  email VARCHAR(120) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  full_name VARCHAR(100) NOT NULL,
  role VARCHAR(20) NOT NULL,
  is_active TINYINT NOT NULL,
  created_at DATETIME NOT NULL,
  employee_id VARCHAR(16),
  prc_license_no VARCHAR(7),
  prc_expiry_date DATE,
  gov_id_type VARCHAR(20),
  gov_id_number VARCHAR(20),
  badge_rfid_uid VARCHAR(40),
  two_factor_enabled TINYINT NOT NULL,
  status VARCHAR(10) NOT NULL,
  PRIMARY KEY (id)
);

CREATE TABLE sessions (
  token_hash CHAR(64) NOT NULL,
  user_id INT NOT NULL,
  created_at DATETIME NOT NULL,
  expires_at DATETIME NOT NULL,
  PRIMARY KEY (token_hash)
);

CREATE TABLE login_attempts (
  id INT NOT NULL,
  username VARCHAR(120) NOT NULL,
  attempted_at DATETIME NOT NULL,
  PRIMARY KEY (id)
);

CREATE TABLE room_types (
  id INT NOT NULL,
  name VARCHAR(60) NOT NULL,
  category VARCHAR(20) NOT NULL,
  ward_kind VARCHAR(20),
  default_beds TINYINT NOT NULL,
  default_amenities VARCHAR(255) NOT NULL,
  is_isolation_unit TINYINT NOT NULL,
  PRIMARY KEY (id)
);

CREATE TABLE rooms (
  id INT NOT NULL,
  room_number VARCHAR(20) NOT NULL,
  room_number_key VARCHAR(20),
  room_type_id INT NOT NULL,
  bed_capacity TINYINT NOT NULL,
  amenities VARCHAR(255) NOT NULL,
  is_maintenance TINYINT NOT NULL,
  is_active TINYINT NOT NULL,
  created_at DATETIME NOT NULL,
  PRIMARY KEY (id)
);

CREATE TABLE beds (
  id INT NOT NULL,
  room_id INT NOT NULL,
  bed_number TINYINT NOT NULL,
  PRIMARY KEY (id)
);

CREATE TABLE patients (
  id INT NOT NULL,
  first_name VARCHAR(60) NOT NULL,
  last_name VARCHAR(60) NOT NULL,
  birth_date DATE NOT NULL,
  sex VARCHAR(20) NOT NULL,
  contact_number VARCHAR(20) NOT NULL,
  is_contagious TINYINT NOT NULL,
  is_critical TINYINT NOT NULL,
  created_at DATETIME NOT NULL,
  PRIMARY KEY (id)
);

CREATE TABLE admissions (
  id INT NOT NULL,
  patient_id INT NOT NULL,
  admitted_at DATETIME NOT NULL,
  status VARCHAR(20) NOT NULL,
  discharged_at DATETIME,
  created_by INT NOT NULL,
  open_patient_id INT,
  PRIMARY KEY (id)
);

CREATE TABLE placements (
  id INT NOT NULL,
  admission_id INT NOT NULL,
  bed_id INT,
  room_id INT,
  status VARCHAR(20) NOT NULL,
  placed_at DATETIME NOT NULL,
  ended_at DATETIME,
  created_by INT NOT NULL,
  is_contagious TINYINT,
  is_critical TINYINT,
  active_bed_id INT,
  open_admission_id INT,
  PRIMARY KEY (id)
);

CREATE TABLE audit_log (
  id INT NOT NULL,
  action VARCHAR(60) NOT NULL,
  user_id INT,
  username VARCHAR(60) NOT NULL,
  detail VARCHAR(255),
  created_at DATETIME NOT NULL,
  actor_role VARCHAR(30),
  employee_id VARCHAR(16),
  action_type VARCHAR(30),
  target_entity VARCHAR(80),
  PRIMARY KEY (id)
);
