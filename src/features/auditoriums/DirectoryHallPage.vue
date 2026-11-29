<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterLink, useRoute } from 'vue-router'
import { appLocale } from '../../composables/usePreferences'
import { cinemaDirectory, directoryCinemaName, directoryHallName } from './directory'

const route = useRoute()
const { t } = useI18n()
const hall = computed(() => cinemaDirectory.find((item) => item.slug === String(route.params.slug)))
</script>

<template>
  <section class="container directory-detail">
    <RouterLink to="/" class="back-link">
      <v-icon icon="mdi-chevron-left" size="20" /> {{ t('ux.backToCinemas') }}
    </RouterLink>
    <div v-if="hall" class="directory-detail__content">
      <h1>{{ directoryHallName(hall, appLocale) }}</h1>
      <p class="directory-detail__venue">
        {{ directoryCinemaName(hall, appLocale) }} · {{ hall.city }}
      </p>
      <div class="directory-detail__status">
        <v-icon icon="mdi-movie-open-outline" size="28" />
        <div>
          <strong>{{ t('ux.moreCinemasSoon') }}</strong>
          <p>{{ t('ux.moreCinemasSoonDetail') }}</p>
        </div>
      </div>
      <dl class="directory-detail__facts">
        <div>
          <dt>{{ appLocale === 'en-GB' ? 'Published capacity' : '公告容量' }}</dt>
          <dd>
            {{
              hall.seatCount?.toLocaleString() ??
              (appLocale === 'en-GB' ? 'Unverified' : '尚未核實')
            }}
          </dd>
          <small v-if="hall.seatCount !== undefined && hall.seatCountBasis === 'unspecified'">
            {{
              appLocale === 'en-GB' ? 'Wheelchair inclusion unconfirmed' : '輪椅席計入方式未核實'
            }}
          </small>
          <small v-else-if="hall.wheelchairSeats !== undefined">
            {{
              hall.seatCountBasis === 'includes-wheelchair'
                ? appLocale === 'en-GB'
                  ? 'Includes wheelchair places: '
                  : '含輪椅席：'
                : appLocale === 'en-GB'
                  ? 'Additional wheelchair places: '
                  : '另有輪椅席：'
            }}
            {{ hall.wheelchairSeats }}
          </small>
        </div>
        <div v-if="hall.format">
          <dt>{{ appLocale === 'en-GB' ? 'Equipment / format' : '設備／格式' }}</dt>
          <dd>{{ hall.format }}</dd>
        </div>
      </dl>
      <p v-if="hall.sourceNote">
        {{ appLocale === 'en-GB' ? (hall.sourceNoteEn ?? hall.sourceNote) : hall.sourceNote }}
      </p>
      <div class="directory-detail__sources">
        <h2>{{ t('app.openSource') }}</h2>
        <p>{{ appLocale === 'en-GB' ? 'Checked: ' : '資料查閱日期：' }}{{ hall.checkedAt }}</p>
        <p v-if="hall.sourceAttribution">{{ hall.sourceAttribution }}</p>
        <a
          v-for="(url, index) in hall.sourceUrls"
          :key="url"
          :href="url"
          target="_blank"
          rel="noopener noreferrer"
        >
          {{ t('app.openSource') }} {{ index + 1 }}
        </a>
      </div>
      <RouterLink to="/" class="back-link">{{ t('ux.backToCinemas') }}</RouterLink>
    </div>
    <p v-else class="search-empty">{{ t('home.noResults') }}</p>
  </section>
</template>
