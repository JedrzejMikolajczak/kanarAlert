import { PbfReader, PbfWriter } from 'pbf';

export interface DecodedStopTimeUpdate {
  stopSequence: number;
  delayS: number | null;
  skipped: boolean;
}

export interface DecodedTripUpdate {
  tripId: string;
  canceled: boolean;
  stopTimeUpdates: DecodedStopTimeUpdate[];
}

export interface DecodedTripUpdatesFeed {
  gtfsRealtimeVersion: string;
  /** Znacznik czasu z `FeedHeader.timestamp` (sekundy Unix) albo `null`, jeśli brak. */
  timestampS: number | null;
  tripUpdates: DecodedTripUpdate[];
}

interface RawFeedHeader {
  gtfsRealtimeVersion: string;
  timestampS: number | null;
}

interface RawTripDescriptor {
  tripId: string;
  scheduleRelationship: number;
}

interface RawStopTimeEvent {
  delayS: number | null;
}

interface RawStopTimeUpdate {
  hasStopSequence: boolean;
  stopSequence: number;
  arrivalDelayS: number | null;
  departureDelayS: number | null;
  scheduleRelationship: number;
}

interface RawTripUpdate {
  trip: RawTripDescriptor | null;
  stopTimeUpdates: DecodedStopTimeUpdate[];
}

interface RawFeedEntity {
  isDeleted: boolean;
  tripUpdate: RawTripUpdate | null;
}

interface RawFeedMessage {
  hasHeader: boolean;
  header: RawFeedHeader;
  tripUpdates: DecodedTripUpdate[];
}

const TRIP_SCHEDULE_CANCELED = 3;
const STOP_TIME_SCHEDULE_SKIPPED = 1;
const STOP_TIME_SCHEDULE_NO_DATA = 2;

function readFeedHeaderField(tag: number, obj: RawFeedHeader, pbf: PbfReader): void {
  if (tag === 1) {
    obj.gtfsRealtimeVersion = pbf.readString();
  } else if (tag === 3) {
    obj.timestampS = pbf.readVarint(false);
  }
}

function readTripDescriptorField(tag: number, obj: RawTripDescriptor, pbf: PbfReader): void {
  if (tag === 1) {
    obj.tripId = pbf.readString();
  } else if (tag === 4) {
    obj.scheduleRelationship = pbf.readVarint(false);
  }
}

function readStopTimeEventField(tag: number, obj: RawStopTimeEvent, pbf: PbfReader): void {
  if (tag === 1) {
    obj.delayS = pbf.readVarint(true);
  }
}

function readStopTimeUpdateField(tag: number, obj: RawStopTimeUpdate, pbf: PbfReader): void {
  if (tag === 1) {
    obj.hasStopSequence = true;
    obj.stopSequence = pbf.readVarint(false);
  } else if (tag === 2) {
    const event: RawStopTimeEvent = { delayS: null };
    pbf.readMessage(readStopTimeEventField, event);
    obj.arrivalDelayS = event.delayS;
  } else if (tag === 3) {
    const event: RawStopTimeEvent = { delayS: null };
    pbf.readMessage(readStopTimeEventField, event);
    obj.departureDelayS = event.delayS;
  } else if (tag === 5) {
    obj.scheduleRelationship = pbf.readVarint(false);
  }
}

function readTripUpdateField(tag: number, obj: RawTripUpdate, pbf: PbfReader): void {
  if (tag === 1) {
    const trip: RawTripDescriptor = { tripId: '', scheduleRelationship: 0 };
    pbf.readMessage(readTripDescriptorField, trip);
    obj.trip = trip;
  } else if (tag === 2) {
    const stu: RawStopTimeUpdate = {
      hasStopSequence: false,
      stopSequence: 0,
      arrivalDelayS: null,
      departureDelayS: null,
      scheduleRelationship: 0,
    };
    pbf.readMessage(readStopTimeUpdateField, stu);
    if (!stu.hasStopSequence) {
      return;
    }
    if (stu.scheduleRelationship === STOP_TIME_SCHEDULE_NO_DATA) {
      return;
    }
    if (stu.scheduleRelationship === STOP_TIME_SCHEDULE_SKIPPED) {
      obj.stopTimeUpdates.push({
        stopSequence: stu.stopSequence,
        delayS: null,
        skipped: true,
      });
      return;
    }
    const delayS = stu.arrivalDelayS ?? stu.departureDelayS;
    if (delayS !== null) {
      obj.stopTimeUpdates.push({
        stopSequence: stu.stopSequence,
        delayS,
        skipped: false,
      });
    }
  }
}

function readFeedEntityField(tag: number, obj: RawFeedEntity, pbf: PbfReader): void {
  if (tag === 2) {
    obj.isDeleted = pbf.readBoolean();
  } else if (tag === 3) {
    const tripUpdate: RawTripUpdate = { trip: null, stopTimeUpdates: [] };
    pbf.readMessage(readTripUpdateField, tripUpdate);
    obj.tripUpdate = tripUpdate;
  }
}

function readFeedMessageField(tag: number, obj: RawFeedMessage, pbf: PbfReader): void {
  if (tag === 1) {
    obj.hasHeader = true;
    pbf.readMessage(readFeedHeaderField, obj.header);
  } else if (tag === 2) {
    const entity: RawFeedEntity = { isDeleted: false, tripUpdate: null };
    pbf.readMessage(readFeedEntityField, entity);
    if (entity.isDeleted || !entity.tripUpdate || !entity.tripUpdate.trip) {
      return;
    }
    const { tripId, scheduleRelationship } = entity.tripUpdate.trip;
    if (tripId.length === 0) {
      return;
    }
    if (scheduleRelationship === TRIP_SCHEDULE_CANCELED) {
      obj.tripUpdates.push({
        tripId,
        canceled: true,
        stopTimeUpdates: [],
      });
      return;
    }
    if (entity.tripUpdate.stopTimeUpdates.length > 0) {
      obj.tripUpdates.push({
        tripId,
        canceled: false,
        stopTimeUpdates: entity.tripUpdate.stopTimeUpdates,
      });
    }
  }
}

/**
 * Dekoduje binarny plik GTFS-RT (`trip_updates.pb`) do uproszczonej reprezentacji.
 * Rzuca błąd dla pustego, uszkodzonego lub niepoprawnego pliku (np. HTML).
 */
export function decodeTripUpdatesFeed(buffer: Uint8Array): DecodedTripUpdatesFeed {
  if (buffer.byteLength === 0) {
    throw new Error('Pusty plik GTFS-RT.');
  }

  const reader = new PbfReader(buffer);
  const raw: RawFeedMessage = {
    hasHeader: false,
    header: {
      gtfsRealtimeVersion: '',
      timestampS: null,
    },
    tripUpdates: [],
  };

  reader.readFields(readFeedMessageField, raw);

  if (reader.pos !== reader.length) {
    throw new Error('Niekompletny lub uszkodzony plik GTFS-RT.');
  }

  if (!raw.hasHeader || raw.header.gtfsRealtimeVersion.trim().length === 0) {
    throw new Error('Brak wymaganego nagłówka FeedHeader w pliku GTFS-RT.');
  }

  return {
    gtfsRealtimeVersion: raw.header.gtfsRealtimeVersion,
    timestampS:
      raw.header.timestampS !== null && raw.header.timestampS > 0 ? raw.header.timestampS : null,
    tripUpdates: raw.tripUpdates,
  };
}

export interface EncodeStopTimeUpdateInput {
  stopSequence?: number;
  arrivalDelayS?: number;
  departureDelayS?: number;
  scheduleRelationship?: number;
}

export interface EncodeTripUpdateInput {
  entityId?: string;
  isDeleted?: boolean;
  tripId: string;
  scheduleRelationship?: number;
  stopTimeUpdates: EncodeStopTimeUpdateInput[];
}

export interface EncodeFeedInput {
  gtfsRealtimeVersion?: string;
  incrementality?: number;
  timestampS?: number;
  tripUpdates: EncodeTripUpdateInput[];
}

/**
 * Koduje próbkę `trip_updates.pb` (wykorzystywane w testach i lokalnych symulacjach źródła HTTP).
 */
export function encodeTripUpdatesFeed(input: EncodeFeedInput): Uint8Array {
  const writer = new PbfWriter();

  writer.writeMessage(
    1,
    (hdr, pbf) => {
      pbf.writeStringField(1, hdr.gtfsRealtimeVersion ?? '1.0');
      pbf.writeVarintField(2, hdr.incrementality ?? 0);
      if (hdr.timestampS !== undefined) {
        pbf.writeVarintField(3, hdr.timestampS);
      }
    },
    input,
  );

  for (let i = 0; i < input.tripUpdates.length; i += 1) {
    const update = input.tripUpdates[i]!;
    writer.writeMessage(
      2,
      (item, pbf) => {
        pbf.writeStringField(1, item.entityId ?? String(i + 1));
        if (item.isDeleted) {
          pbf.writeBooleanField(2, true);
        }
        pbf.writeMessage(
          3,
          (tu, pbfTu) => {
            pbfTu.writeMessage(
              1,
              (trip, pbfTrip) => {
                pbfTrip.writeStringField(1, trip.tripId);
                if (trip.scheduleRelationship !== undefined) {
                  pbfTrip.writeVarintField(4, trip.scheduleRelationship);
                }
              },
              tu,
            );
            for (const stu of tu.stopTimeUpdates) {
              pbfTu.writeMessage(
                2,
                (st, pbfSt) => {
                  if (st.stopSequence !== undefined) {
                    pbfSt.writeVarintField(1, st.stopSequence);
                  }
                  if (st.arrivalDelayS !== undefined) {
                    pbfSt.writeMessage(
                      2,
                      (ev, pbfEv) => {
                        pbfEv.writeVarintField(1, ev.arrivalDelayS!);
                      },
                      st,
                    );
                  }
                  if (st.departureDelayS !== undefined) {
                    pbfSt.writeMessage(
                      3,
                      (ev, pbfEv) => {
                        pbfEv.writeVarintField(1, ev.departureDelayS!);
                      },
                      st,
                    );
                  }
                  if (st.scheduleRelationship !== undefined) {
                    pbfSt.writeVarintField(5, st.scheduleRelationship);
                  }
                },
                stu,
              );
            }
          },
          item,
        );
      },
      update,
    );
  }

  return writer.finish();
}
