-- D-100 (owner): the family fund is a private family fund, not a public one; it is enabled without a licence number
-- (the number stays optional, shown when given).
alter table fund drop constraint fund_check;

-- D-101 (owner): who sees a woman's name and place in the tree. NULL means the default: for a woman, her mahrams and
-- the women of the family; for a man, every verified relative (as before). She may widen it after she joins.
alter table privacy_setting add column presence_audience text check (presence_audience in ('verified', 'close', 'mahrams_women'));
