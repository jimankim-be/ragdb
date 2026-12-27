create table member (id text primary key, name text not null, member_grade text not null);
create table loan (id text primary key, member_id text not null, book_id text not null, due_date text not null, returned_at text);
create table reservation (id text primary key, member_id text not null, book_id text not null, reserved_at text not null);
