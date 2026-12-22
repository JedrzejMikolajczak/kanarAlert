CREATE TABLE gtfs_meta (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  valid_from TEXT NOT NULL,
  valid_to TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  attribution TEXT NOT NULL,
  feed_publisher_name TEXT,
  source_file TEXT
);

CREATE TABLE gtfs_feed_info (
  feed_publisher_name TEXT NOT NULL,
  feed_publisher_url TEXT NOT NULL,
  feed_lang TEXT NOT NULL,
  feed_start_date TEXT,
  feed_end_date TEXT
);

CREATE TABLE gtfs_agency (
  agency_id TEXT PRIMARY KEY,
  agency_name TEXT NOT NULL,
  agency_url TEXT NOT NULL,
  agency_timezone TEXT NOT NULL,
  agency_phone TEXT,
  agency_lang TEXT
);

CREATE TABLE gtfs_calendar (
  service_id TEXT PRIMARY KEY,
  monday INTEGER NOT NULL,
  tuesday INTEGER NOT NULL,
  wednesday INTEGER NOT NULL,
  thursday INTEGER NOT NULL,
  friday INTEGER NOT NULL,
  saturday INTEGER NOT NULL,
  sunday INTEGER NOT NULL,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL
);

CREATE TABLE gtfs_calendar_dates (
  service_id TEXT NOT NULL,
  date TEXT NOT NULL,
  exception_type INTEGER NOT NULL CHECK (exception_type IN (1, 2)),
  PRIMARY KEY (service_id, date)
);

CREATE TABLE gtfs_routes (
  route_id TEXT PRIMARY KEY,
  agency_id TEXT,
  route_short_name TEXT NOT NULL,
  route_long_name TEXT NOT NULL,
  route_desc TEXT,
  route_type INTEGER NOT NULL,
  route_color TEXT NOT NULL,
  route_text_color TEXT NOT NULL
);

CREATE TABLE gtfs_stop_groups (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  name_normalized TEXT NOT NULL,
  lat REAL NOT NULL,
  lon REAL NOT NULL
);

CREATE TABLE gtfs_stop_group_lines (
  stop_group_id TEXT NOT NULL,
  line TEXT NOT NULL,
  PRIMARY KEY (stop_group_id, line)
);

CREATE TABLE gtfs_stops (
  stop_id TEXT PRIMARY KEY,
  stop_code TEXT,
  stop_name TEXT NOT NULL,
  stop_lat REAL NOT NULL,
  stop_lon REAL NOT NULL,
  zone_id TEXT,
  group_id TEXT NOT NULL
);

CREATE TABLE gtfs_trips (
  trip_id TEXT PRIMARY KEY,
  route_id TEXT NOT NULL,
  service_id TEXT NOT NULL,
  trip_headsign TEXT NOT NULL,
  direction_id INTEGER,
  shape_id TEXT,
  wheelchair_accessible INTEGER,
  brigade TEXT
);

CREATE TABLE gtfs_stop_times (
  trip_id TEXT NOT NULL,
  stop_sequence INTEGER NOT NULL,
  stop_id TEXT NOT NULL,
  arrival_time_s INTEGER NOT NULL,
  departure_time_s INTEGER NOT NULL,
  stop_headsign TEXT,
  pickup_type INTEGER NOT NULL DEFAULT 0,
  drop_off_type INTEGER NOT NULL DEFAULT 0,
  shape_dist_traveled REAL
);

CREATE TABLE gtfs_shapes (
  shape_id TEXT NOT NULL,
  shape_pt_sequence INTEGER NOT NULL,
  shape_pt_lat REAL NOT NULL,
  shape_pt_lon REAL NOT NULL,
  shape_dist_traveled REAL
);

CREATE TABLE gtfs_transfers (
  from_stop_id TEXT NOT NULL,
  to_stop_id TEXT NOT NULL,
  transfer_type INTEGER NOT NULL DEFAULT 0,
  min_transfer_time INTEGER
);

CREATE INDEX idx_gtfs_calendar_dates_date ON gtfs_calendar_dates(date);
CREATE INDEX idx_gtfs_stop_groups_name_norm ON gtfs_stop_groups(name_normalized);
CREATE INDEX idx_gtfs_stops_group ON gtfs_stops(group_id);
CREATE INDEX idx_gtfs_stops_name ON gtfs_stops(stop_name);
CREATE INDEX idx_gtfs_trips_service ON gtfs_trips(service_id);
CREATE INDEX idx_gtfs_trips_route ON gtfs_trips(route_id);
CREATE INDEX idx_gtfs_trips_shape ON gtfs_trips(shape_id);
CREATE UNIQUE INDEX idx_gtfs_stop_times_trip_seq ON gtfs_stop_times(trip_id, stop_sequence);
CREATE INDEX idx_gtfs_stop_times_stop_dep ON gtfs_stop_times(stop_id, departure_time_s);
CREATE INDEX idx_gtfs_shapes_id_seq ON gtfs_shapes(shape_id, shape_pt_sequence);
