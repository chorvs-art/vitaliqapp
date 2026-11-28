import { ArrowRight, Check, Link2, Lock } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { AppText } from '@/components/ui/app-text';
import { Divider, Screen, SectionLabel, SubScreenHeader } from '@/components/ui/screen';
import { fonts, PAGE_X, radius, space } from '@/constants/theme';
import { PLANS, SAFETY_ALWAYS_FREE, type Plan } from '@/data/sample';
import { useColors } from '@/state/theme';

/**
 * Proposed plans. The institutional card is deliberately last and reads differently:
 * it is a conversation with a university, not a button a student presses.
 */
export default function SubscriptionScreen() {
  const colors = useColors();
  const [current, setCurrent] = useState<string>('free');

  const student = PLANS.filter((p) => p.id !== 'institutional');
  const campus = PLANS.find((p) => p.id === 'institutional');

  return (
    <Screen
      header={
        <SubScreenHeader
          title="Plans"
          subtitle="Vitaliq is useful for free. Paying buys more history and more detail, never your own safety."
          fallback="/settings"
        />
      }>
      <View style={{ paddingHorizontal: PAGE_X, marginTop: space.xxl, gap: space.lg }}>
        {student.map((plan) => (
          <PlanCard
            key={plan.id}
            plan={plan}
            current={plan.id === current}
            onChoose={() => setCurrent(plan.id)}
          />
        ))}
      </View>

      {campus ? (
        <View style={{ paddingHorizontal: PAGE_X, marginTop: space.section }}>
          <SectionLabel>For universities</SectionLabel>
          <CampusCard plan={campus} />
        </View>
      ) : null}

      <View style={{ paddingHorizontal: PAGE_X, marginTop: space.section }}>
        <View
          style={{
            borderRadius: radius.card,
            borderWidth: 1,
            borderColor: colors.outline,
            padding: space.xl,
            gap: space.md,
          }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
            <Lock size={16} color={colors.good} strokeWidth={2.2} />
            <AppText variant="label" caps color={colors.good} style={{ fontFamily: fonts.semibold }}>
              Always free
            </AppText>
          </View>
          <AppText variant="body" style={{ lineHeight: 23 }}>
            These never sit behind a payment, on any plan:
          </AppText>
          <View style={{ gap: space.sm, marginTop: 2 }}>
            {SAFETY_ALWAYS_FREE.map((item) => (
              <View key={item} style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
                <Check size={15} color={colors.good} strokeWidth={2.4} />
                <AppText variant="body" style={{ flex: 1 }}>
                  {item}
                </AppText>
              </View>
            ))}
          </View>
          <View style={{ marginTop: space.sm }}>
            <Divider />
          </View>
          <AppText variant="caption" color={colors.muted} style={{ lineHeight: 19 }}>
            If a reading of yours changes in a way worth knowing about, you are told. Whether you pay
            has nothing to do with it.
          </AppText>
        </View>
      </View>

      <View style={{ paddingHorizontal: PAGE_X, marginTop: space.xxl }}>
        <AppText variant="caption" color={colors.muted} style={{ lineHeight: 19 }}>
          Prices are proposed and nothing here charges you. Cancelling leaves your readings and your
          history in place; you keep the free tier.
        </AppText>
      </View>
    </Screen>
  );
}

function PlanCard({ plan, current, onChoose }: { plan: Plan; current: boolean; onChoose: () => void }) {
  const colors = useColors();
  const featured = plan.featured;

  return (
    <View
      style={{
        borderRadius: radius.card,
        borderWidth: featured ? 2 : 1,
        borderColor: featured ? colors.accent : colors.outline,
        backgroundColor: featured ? colors.chipFill : colors.paper,
        padding: space.xl,
        gap: space.md,
      }}>
      <AppText
        variant="label"
        caps
        color={featured ? colors.accentText : colors.indigo}
        style={{ fontFamily: fonts.semibold }}>
        {plan.kicker}
      </AppText>

      <AppText variant="heading" style={{ fontFamily: fonts.bold }}>
        {plan.name}
      </AppText>

      <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 6 }}>
        <AppText variant="hero" style={{ fontSize: 44, lineHeight: 50 }}>
          {plan.price}
        </AppText>
        <AppText variant="caption" color={colors.muted}>
          / {plan.period}
        </AppText>
      </View>

      <AppText variant="body" color={colors.muted} style={{ lineHeight: 22 }}>
        {plan.blurb}
      </AppText>

      <View style={{ gap: space.sm, marginTop: space.xs }}>
        {plan.features.map((f) => (
          <View key={f} style={{ flexDirection: 'row', alignItems: 'flex-start', gap: space.sm }}>
            <View style={{ paddingTop: 3 }}>
              <Check size={15} color={featured ? colors.accentText : colors.good} strokeWidth={2.4} />
            </View>
            <AppText variant="body" style={{ flex: 1, lineHeight: 22 }}>
              {f}
            </AppText>
          </View>
        ))}
      </View>

      {plan.note ? (
        <AppText variant="caption" color={colors.muted} style={{ lineHeight: 19, marginTop: 2 }}>
          {plan.note}
        </AppText>
      ) : null}

      <Pressable
        role="button"
        aria-label={current ? `${plan.name} is your current plan` : plan.cta}
        disabled={current}
        onPress={onChoose}
        style={({ pressed }) => ({
          marginTop: space.sm,
          height: 54,
          borderRadius: radius.pill,
          alignItems: 'center',
          justifyContent: 'center',
          flexDirection: 'row',
          gap: space.sm,
          backgroundColor: current ? 'transparent' : featured ? colors.accent : colors.paper,
          borderWidth: current || !featured ? 1 : 0,
          borderColor: current ? colors.outline : colors.outline,
          opacity: pressed ? 0.8 : 1,
        })}>
        <AppText
          variant="heading"
          color={current ? colors.muted : featured ? colors.onIndigo : colors.ink}
          style={{ fontFamily: fonts.semibold, fontSize: 15 }}>
          {current ? 'Your current plan' : plan.cta}
        </AppText>
        {current ? null : (
          <ArrowRight size={17} color={featured ? colors.onIndigo : colors.ink} strokeWidth={2.2} />
        )}
      </Pressable>
    </View>
  );
}

function CampusCard({ plan }: { plan: Plan }) {
  const colors = useColors();
  return (
    <View
      style={{
        marginTop: space.md,
        borderRadius: radius.card,
        backgroundColor: colors.indigo,
        padding: space.xl,
        gap: space.md,
      }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
        <View
          aria-hidden
          style={{
            width: 44,
            height: 44,
            borderRadius: 22,
            backgroundColor: colors.indigoSoft,
            alignItems: 'center',
            justifyContent: 'center',
          }}>
          <Link2 size={20} color={colors.score} strokeWidth={2} />
        </View>
        <AppText variant="label" caps color={colors.score} style={{ fontFamily: fonts.semibold, flex: 1 }}>
          {plan.kicker}
        </AppText>
      </View>

      <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 6 }}>
        <AppText variant="hero" color={colors.onIndigo} style={{ fontSize: 40, lineHeight: 46 }}>
          {plan.price}
        </AppText>
        <AppText variant="caption" color={colors.onIndigoMuted}>
          / {plan.period}
        </AppText>
      </View>

      <AppText variant="body" color={colors.onIndigoMuted} style={{ lineHeight: 22 }}>
        {plan.blurb}
      </AppText>

      <View style={{ gap: space.sm, marginTop: space.xs }}>
        {plan.features.map((f) => (
          <View key={f} style={{ flexDirection: 'row', alignItems: 'flex-start', gap: space.sm }}>
            <View style={{ paddingTop: 3 }}>
              <Check size={15} color={colors.score} strokeWidth={2.4} />
            </View>
            <AppText variant="body" color={colors.onIndigo} style={{ flex: 1, lineHeight: 22 }}>
              {f}
            </AppText>
          </View>
        ))}
      </View>

      <Pressable
        role="button"
        aria-label="Talk to us about campus access"
        onPress={() => {}}
        style={({ pressed }) => ({
          marginTop: space.md,
          alignSelf: 'flex-start',
          height: 50,
          paddingHorizontal: space.xl,
          borderRadius: radius.pill,
          borderWidth: 1,
          borderColor: colors.onIndigoMuted,
          flexDirection: 'row',
          alignItems: 'center',
          gap: space.sm,
          opacity: pressed ? 0.7 : 1,
        })}>
        <AppText variant="heading" color={colors.onIndigo} style={{ fontFamily: fonts.semibold, fontSize: 15 }}>
          {plan.cta}
        </AppText>
        <ArrowRight size={17} color={colors.onIndigo} strokeWidth={2.2} />
      </Pressable>

      <AppText variant="caption" color={colors.onIndigoMuted} style={{ lineHeight: 19, marginTop: space.xs }}>
        A university never sees one student&rsquo;s readings. Any reporting is aggregate, and only
        where that has been agreed separately.
      </AppText>
    </View>
  );
}
