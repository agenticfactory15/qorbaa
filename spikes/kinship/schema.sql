-- Spike A schema: the kinship-relevant subset of DATA-MODEL §2.2 (records and persons are 1:1 here).
DROP TABLE IF EXISTS relation, person CASCADE;
CREATE TABLE person (id int PRIMARY KEY, gender char(1) NOT NULL, gen int, birth_year int, life_status text, registered boolean, component int);
-- kind: P = parent→child, M = milk mother→nursed child, S = spouse (stored once, a<b)
CREATE TABLE relation (id int PRIMARY KEY, kind char(1) NOT NULL, from_id int NOT NULL REFERENCES person, to_id int NOT NULL REFERENCES person, status text NOT NULL);
CREATE INDEX relation_to ON relation (to_id) WHERE status = 'confirmed';
CREATE INDEX relation_from ON relation (from_id) WHERE status = 'confirmed';
CREATE INDEX person_component ON person (component);
