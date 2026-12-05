PRAGMA foreign_keys=ON;
CREATE TABLE metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE places (
 rowid INTEGER PRIMARY KEY,
 id TEXT NOT NULL UNIQUE,
 source_id TEXT NOT NULL UNIQUE,
 name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 120),
 address TEXT NOT NULL,
 area TEXT NOT NULL,
 province TEXT NOT NULL,
 latitude REAL NOT NULL CHECK(latitude BETWEEN -35 AND -22),
 longitude REAL NOT NULL CHECK(longitude BETWEEN 16 AND 34),
 category TEXT NOT NULL CHECK(category IN ('spaza','variety','wholesale')),
 types TEXT NOT NULL,
 phone TEXT NOT NULL,
 email TEXT NOT NULL,
 website TEXT NOT NULL,
 source_records TEXT NOT NULL,
 confidence REAL,
 operating_status TEXT
);
CREATE VIRTUAL TABLE place_bounds USING rtree(rowid,min_lat,max_lat,min_lon,max_lon);
CREATE TRIGGER places_insert AFTER INSERT ON places BEGIN
 INSERT INTO place_bounds VALUES(new.rowid,new.latitude,new.latitude,new.longitude,new.longitude);
END;
CREATE TRIGGER places_delete AFTER DELETE ON places BEGIN
 DELETE FROM place_bounds WHERE rowid=old.rowid;
END;
CREATE INDEX places_category ON places(category);
CREATE INDEX places_locality ON places(province,area);

-- Offline-built, immutable full-text index. Keep data and index in one snapshot.
CREATE VIRTUAL TABLE place_text USING fts5(name,address,area,types,content='places',content_rowid='rowid',tokenize='unicode61 remove_diacritics 2');
CREATE TRIGGER place_text_insert AFTER INSERT ON places BEGIN
 INSERT INTO place_text(rowid,name,address,area,types) VALUES(new.rowid,new.name,new.address,new.area,new.types);
END;
CREATE TRIGGER place_text_delete AFTER DELETE ON places BEGIN
 INSERT INTO place_text(place_text,rowid,name,address,area,types) VALUES('delete',old.rowid,old.name,old.address,old.area,old.types);
END;
CREATE TRIGGER place_text_update AFTER UPDATE OF name,address,area,types ON places BEGIN
 INSERT INTO place_text(place_text,rowid,name,address,area,types) VALUES('delete',old.rowid,old.name,old.address,old.area,old.types);
 INSERT INTO place_text(rowid,name,address,area,types) VALUES(new.rowid,new.name,new.address,new.area,new.types);
END;
